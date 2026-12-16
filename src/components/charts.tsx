import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { money, moneyShort } from '@/lib/utils'

/* Flat, high-contrast palette: green, signal gold, ink, then supporting hues */
export const PALETTE = ['#0f7745', '#f9c22e', '#0d0f0e', '#33aa6c', '#0ea5e9', '#ef4444', '#8b5cf6', '#a8a29e']
const MUTED = '#6b6b66'
const tip = {
  formatter: (v: number) => money(v),
  cursor: { fill: 'rgb(13 15 14 / 0.04)', stroke: '#0d0f0e', strokeOpacity: 0.15 },
  contentStyle: { borderRadius: 14, border: 'none', background: '#0d0f0e', color: '#fff', fontSize: 12, padding: '10px 14px' },
  itemStyle: { color: '#fff', padding: '1px 0' },
  labelStyle: { fontWeight: 700, color: '#fff', marginBottom: 4 },
}
const axis = { tick: { fontSize: 11, fill: MUTED, fontWeight: 500 }, axisLine: false, tickLine: false } as const
const legend = { wrapperStyle: { fontSize: 12, fontWeight: 600, paddingTop: 10 }, iconType: 'circle' as const, iconSize: 9 }
const grid = <CartesianGrid stroke="#0d0f0e" strokeOpacity={0.07} vertical={false} />

export function IncomeExpenseLine({ data }: { data: { label: string; income: number; expenses: number; merchandise?: number }[] }) {
  const series = [
    { key: 'income', name: 'Income', color: '#0f7745' },
    { key: 'expenses', name: 'Expenses', color: '#ef4444' },
    ...(data[0]?.merchandise !== undefined ? [{ key: 'merchandise', name: 'Merchandise (net)', color: '#e9a90f' }] : []),
  ]
  return (
    <ResponsiveContainer width="100%" height={290}>
      <LineChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
        {grid}
        <XAxis dataKey="label" {...axis} dy={6} />
        <YAxis tickFormatter={moneyShort} {...axis} width={64} />
        <Tooltip {...tip} /><Legend {...legend} />
        {series.map((s) => <Line key={s.key} type="linear" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={3} dot={false} activeDot={{ r: 5, strokeWidth: 3, stroke: '#fff' }} />)}
      </LineChart>
    </ResponsiveContainer>
  )
}

export function GroupedBars({ data, bars, height = 280 }: { data: Record<string, string | number>[]; bars: { key: string; name: string; color: string }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ left: 0, right: 8, top: 8 }} barGap={4}>
        {grid}
        <XAxis dataKey="label" {...axis} interval={0} angle={data.length > 5 ? -20 : 0} textAnchor={data.length > 5 ? 'end' : 'middle'} height={data.length > 5 ? 60 : 30} />
        <YAxis tickFormatter={moneyShort} {...axis} width={64} />
        <Tooltip {...tip} /><Legend {...legend} />
        {bars.map((b) => <Bar key={b.key} dataKey={b.key} name={b.name} fill={b.color} radius={[8, 8, 8, 8]} maxBarSize={22} />)}
      </BarChart>
    </ResponsiveContainer>
  )
}

export function Donut({ data, centerLabel }: { data: { name: string; value: number }[]; centerLabel?: string }) {
  const d = data.filter((x) => x.value > 0)
  if (!d.length) return <p className="py-16 text-center text-sm text-stone-500">No approved figures in this period</p>
  const total = d.reduce((s, x) => s + x.value, 0)
  return (
    <div className="relative">
      <ResponsiveContainer width="100%" height={270}>
        <PieChart>
          <Pie data={d} dataKey="value" nameKey="name" innerRadius={62} outerRadius={96} paddingAngle={3} cornerRadius={6} stroke="none" cy="44%">
            {d.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
          </Pie>
          <Tooltip {...tip} /><Legend {...legend} />
        </PieChart>
      </ResponsiveContainer>
      {centerLabel && <div className="pointer-events-none absolute inset-x-0 top-[44%] -translate-y-1/2 text-center">
        <p className="text-[11px] font-semibold text-stone-500">{centerLabel}</p>
        <p className="num font-display text-lg font-extrabold text-ink">{moneyShort(total)}</p>
      </div>}
    </div>
  )
}
