import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ShieldOff } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { Button, EmptyState, Spinner } from '@/components/ui'
import PublicLayout from '@/layouts/PublicLayout'
import type { Action, Module } from '@/lib/permissions'

/** After a new version goes live, an open tab may ask for page files that no longer exist.
 *  Then reload once to pick up the new version instead of showing a blank page. */
function reloadForNewVersion(err: unknown): never {
  const key = 'arena.reloadedFor'
  if (sessionStorage.getItem(key) !== location.pathname) {
    sessionStorage.setItem(key, location.pathname)
    location.reload()
  }
  throw err
}
const L = (f: () => Promise<{ default: React.ComponentType }>) => lazy(() => f().then((m) => { sessionStorage.removeItem('arena.reloadedFor'); return m }, reloadForNewVersion))
// Public site & store
const Home = L(() => import('@/pages/public/Home'))
const PublicEvents = L(() => import('@/pages/public/Events'))
const EventPage = L(() => import('@/pages/public/EventPage'))
const Scoreboard = L(() => import('@/pages/public/Scoreboard'))
const CommitteePage = L(() => import('@/pages/public/Committee'))
const PropertyPage = L(() => import('@/pages/public/PropertyPage'))
const Shop = L(() => import('@/pages/public/Shop'))
const ProductPage = L(() => import('@/pages/public/Product'))
const Cart = L(() => import('@/pages/public/Cart'))
const Checkout = L(() => import('@/pages/public/Checkout'))
const OrderStatus = L(() => import('@/pages/public/OrderStatus'))
const Account = L(() => import('@/pages/public/Account'))
const Contact = L(() => import('@/pages/public/Contact'))
// Admin (its frame too, so public visitors never download it)
const AdminLayout = L(() => import('@/layouts/AdminLayout'))
const Login =L(() => import('@/pages/admin/Login'))
const ResetPassword = L(() => import('@/pages/admin/ResetPassword'))
const Dashboard = L(() => import('@/pages/admin/Dashboard'))
const Members = L(() => import('@/pages/admin/Members'))
const Committees = L(() => import('@/pages/admin/Committees'))
const OrgChart = L(() => import('@/pages/admin/OrgChart'))
const Users = L(() => import('@/pages/admin/Users'))
const UserProfile = L(() => import('@/pages/admin/UserProfile'))
const AccessControl = L(() => import('@/pages/admin/AccessControl'))
const Properties = L(() => import('@/pages/admin/Properties'))
const NoticesAdmin = L(() => import('@/pages/admin/Notices'))
const Events = L(() => import('@/pages/admin/Events'))
const EventDetail = L(() => import('@/pages/admin/EventDetail'))
const Finance = L(() => import('@/pages/admin/Finance'))
const Approvals = L(() => import('@/pages/admin/Approvals'))
const Products = L(() => import('@/pages/admin/Products'))
const Orders = L(() => import('@/pages/admin/Orders'))
const OrderDetail = L(() => import('@/pages/admin/OrderDetail'))
const StaffSales = L(() => import('@/pages/admin/StaffSales'))
const Payments = L(() => import('@/pages/admin/Payments'))
const Inventory = L(() => import('@/pages/admin/Inventory'))
const Reports = L(() => import('@/pages/admin/Reports'))
const Notifications = L(() => import('@/pages/admin/Notifications'))
const AuditLog = L(() => import('@/pages/admin/AuditLog'))
const Settings = L(() => import('@/pages/admin/Settings'))
const MyProfile = L(() => import('@/pages/admin/MyProfile'))

function Loading() {
  return <div className="flex min-h-[50vh] items-center justify-center"><Spinner className="size-8" /></div>
}

/** Route guard. The database enforces the same rules; this only avoids showing pages a user cannot use. */
function Guard({ need, allow, children }: { need?: [Module, Action][]; allow?: (a: ReturnType<typeof useAuth>) => boolean; children: ReactNode }) {
  const auth = useAuth()
  const ok = (need ? need.some(([m, a]) => auth.can(m, a)) : true) && (allow ? allow(auth) : true)
  if (!ok) return <EmptyState icon={ShieldOff} title="Access denied" description="Your account does not have permission to open this page." action={<Button asChild variant="outline"><a href="/admin">Back to dashboard</a></Button>} />
  return <>{children}</>
}

function RequireStaff({ children }: { children: ReactNode }) {
  const { loading, session, staff } = useAuth()
  const loc = useLocation()
  if (loading) return <Loading />
  if (!session) return <Navigate to="/admin/login" replace state={{ from: loc.pathname + loc.search }} />
  if (!staff || staff.status !== 'active') return <Navigate to="/admin/login?inactive=1" replace />
  return <>{children}</>
}

const financeView: [Module, Action][] = [['financial_management', 'view'], ['income_transactions', 'view'], ['expense_transactions', 'view'], ['expense_transactions', 'create'], ['income_transactions', 'create']]

export default function App() {
  const qc = useQueryClient()
  // Event statuses follow their dates (migration 0034). Bring them up to date once per visit;
  // if any changed, refetch so pages show the new status. Silent if the function is not there yet.
  useEffect(() => {
    supabase.rpc('refresh_event_statuses').then(({ data }) => {
      if (typeof data === 'number' && data > 0) void qc.invalidateQueries()
    }, () => {})
  }, [qc])
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<Home />} />
          <Route path="events" element={<PublicEvents />} />
          <Route path="events/:slug" element={<EventPage />} />
          <Route path="committee" element={<CommitteePage />} />
          <Route path="properties/:key" element={<PropertyPage />} />
          {/* short links such as /riva or /ulagalla; unknown words show the property list */}
          <Route path=":key" element={<PropertyPage />} />
          <Route path="shop" element={<Shop />} />
          <Route path="shop/:slug" element={<ProductPage />} />
          <Route path="cart" element={<Cart />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="order/:orderNo" element={<OrderStatus />} />
          <Route path="track" element={<OrderStatus />} />
          <Route path="account" element={<Account />} />
          <Route path="contact" element={<Contact />} />
        </Route>

        <Route path="scoreboard/:slug" element={<Scoreboard />} />
        <Route path="admin/login" element={<Login />} />
        <Route path="admin/reset-password" element={<ResetPassword />} />
        <Route path="admin" element={<RequireStaff><AdminLayout /></RequireStaff>}>
          <Route index element={<Dashboard />} />
          <Route path="profile" element={<MyProfile />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="members/:view?" element={<Guard need={[['members', 'view']]}><Members /></Guard>} />
          <Route path="committees" element={<Guard need={[['committees', 'view']]}><Committees /></Guard>} />
          <Route path="organisation" element={<OrgChart />} />
        <Route path="notices" element={<Guard need={[['committees', 'view']]}><NoticesAdmin /></Guard>} />
          <Route path="users" element={<Guard need={[['user_management', 'view']]}><Users /></Guard>} />
          <Route path="users/:id" element={<Guard need={[['user_management', 'view']]}><UserProfile /></Guard>} />
          <Route path="access" element={<Guard allow={(a) => a.isSuperAdmin}><AccessControl /></Guard>} />
        <Route path="properties" element={<Guard allow={(a) => a.isSuperAdmin}><Properties /></Guard>} />
          <Route path="events" element={<Events />} />
          <Route path="events/:id" element={<EventDetail />} />
          <Route path="finance" element={<Guard need={financeView}><Finance /></Guard>} />
          <Route path="approvals" element={<Guard need={[['financial_management', 'approve'], ['expense_approvals', 'view'], ['expense_approvals', 'approve'], ['income_transactions', 'approve']]}><Approvals /></Guard>} />
          <Route path="products" element={<Guard need={[['merchandise', 'view']]}><Products /></Guard>} />
          <Route path="orders" element={<Guard need={[['orders', 'view']]}><Orders /></Guard>} />
          <Route path="orders/:id" element={<Guard need={[['orders', 'view']]}><OrderDetail /></Guard>} />
          <Route path="sales/:view?" element={<Guard need={[['orders', 'view']]}><StaffSales /></Guard>} />
          <Route path="payments" element={<Guard need={[['payments', 'view']]}><Payments /></Guard>} />
          <Route path="inventory" element={<Guard need={[['inventory', 'view']]}><Inventory /></Guard>} />
          <Route path="reports" element={<Guard need={[['reports', 'view'], ['financial_management', 'view']]}><Reports /></Guard>} />
          <Route path="audit" element={<Guard need={[['audit_logs', 'view']]}><AuditLog /></Guard>} />
          <Route path="settings" element={<Guard need={[['system_settings', 'view']]} allow={() => true}><Settings /></Guard>} />
        </Route>
        <Route path="*" element={<EmptyState title="Page not found" action={<Button asChild variant="outline"><a href="/">Go home</a></Button>} />} />
      </Routes>
    </Suspense>
  )
}
