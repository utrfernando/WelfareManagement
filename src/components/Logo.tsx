import { cn } from '@/lib/utils'

/** The society's logo: its name in plain lettering on two lines. Set the size and colour with a text class. */
export function Logo({ className }: { className?: string }) {
  return <span className={cn('block font-sans font-medium tracking-[-0.01em] whitespace-nowrap', className, 'leading-[1.15]')}>Welfare Society <br />of Uga Resorts</span>
}
