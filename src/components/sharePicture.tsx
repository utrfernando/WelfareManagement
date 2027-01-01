/* Shows a list picture with buttons to copy, save or share it, and a PDF to print. */
import { useEffect, useState, type ReactNode } from 'react'
import { FileText, ImageDown, MessageCircle, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Dialog, Notice, Spinner } from '@/components/ui'
import { download } from '@/lib/export'
import { listPicture } from '@/lib/listPicture'
import { errMsg, today } from '@/lib/utils'

export function SharePictureDialog({ picture, onPdf, onClose, children }: { picture: Parameters<typeof listPicture>[0]; onPdf?: () => Promise<void>; onClose: () => void; children?: ReactNode }) {
  const [pic, setPic] = useState<{ blob: Blob; url: string } | null>(null)
  const [error, setError] = useState('')
  const key = JSON.stringify(picture)
  useEffect(() => {
    let url = '', gone = false
    setPic(null); setError('')
    listPicture(JSON.parse(key)).then((blob) => { if (!gone) { url = URL.createObjectURL(blob); setPic({ blob, url }) } }, (e) => { if (!gone) setError(errMsg(e)) })
    return () => { gone = true; if (url) URL.revokeObjectURL(url) }
  }, [key])
  const name = `${picture.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${today()}.png`
  const file = pic && new File([pic.blob], name, { type: 'image/png' })
  const canShare = !!file && !!navigator.canShare?.({ files: [file] })
  const copy = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': pic!.blob })]); toast.success('Picture copied. Open the WhatsApp chat and press Ctrl + V.') }
    catch { download(pic!.blob, name); toast.success('Picture saved in Downloads. Attach it in WhatsApp.') }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Share or print" description="Send the picture on WhatsApp, or save a PDF to print."
      footer={<div className="flex flex-wrap justify-end gap-2">
        {onPdf && <Button variant="outline" onClick={() => onPdf().catch((e) => toast.error(errMsg(e)))}><FileText />PDF to print</Button>}
        <Button variant="outline" disabled={!pic} onClick={() => download(pic!.blob, name)}><ImageDown />Save picture</Button>
        {canShare && <Button variant="outline" onClick={() => navigator.share({ files: [file!], title: picture.title }).catch((e: Error) => { if (e.name !== 'AbortError') toast.error(errMsg(e)) })}><Share2 />Share</Button>}
        <Button disabled={!pic} onClick={copy}><MessageCircle />Copy picture</Button>
      </div>}>
      {children}
      {error ? <Notice tone="warn">{error}</Notice> : pic ? <img src={pic.url} alt={`${picture.title}: who has paid and who still owes`} className="mx-auto w-full max-w-sm rounded-2xl border border-ink/10" />
        : <div className="flex justify-center py-16"><Spinner className="size-7" /></div>}
    </Dialog>
  )
}
