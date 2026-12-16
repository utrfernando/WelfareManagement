import { Mail, MapPin, Phone } from 'lucide-react'
import { useSettings } from '@/lib/hooks'
import { Card, CardBody } from '@/components/ui'

export default function Contact() {
  const s = useSettings()
  const c = (s.data?.contact ?? {}) as Record<string, string>
  const items = [[Mail, 'Email', c.email, c.email && `mailto:${c.email}`], [Phone, 'Phone', c.phone, c.phone && `tel:${c.phone.replace(/\s/g, '')}`], [MapPin, 'Address', c.address, null]] as const
  return (
    <div className="mx-auto max-w-4xl px-4 pt-14 pb-20 sm:px-8">
      <h1 className="font-display text-[44px] leading-[0.95] font-extrabold text-ink sm:text-[64px]">Contact us</h1>
      <p className="mt-2 text-stone-600">Questions about events, merchandise or welfare support? Reach the committee here.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {items.map(([Icon, label, value, href]) => (
          <Card key={label}><CardBody>
            <Icon className="mb-3 size-6 text-gold-500" />
            <p className="text-sm text-stone-500">{label}</p>
            {value ? (href ? <a className="font-medium text-brand-900 hover:underline break-words" href={href}>{value}</a> : <p className="whitespace-pre-line font-medium text-brand-900">{value}</p>) : <p className="text-stone-400">Not set</p>}
          </CardBody></Card>
        ))}
      </div>
    </div>
  )
}
