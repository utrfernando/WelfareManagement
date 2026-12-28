/* Full-screen scoreboard for a projector or TV at the venue. Refreshes by itself every 10 seconds. */
import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { supabase, unwrap } from '@/lib/supabase'
import { usePublicEvent } from './shared'

type Standing = { team_id: string; team_name: string; colour: string | null; points: number; golds: number; silvers: number; bronzes: number }
type Result = { game_id: string; game: string; place: number; winner: string; house: string | null; score: string | null; created_at: string }
const live = { refetchInterval: 10_000, refetchIntervalInBackground: true }

export default function Scoreboard() {
  const { slug } = useParams()
  const event = usePublicEvent(slug)
  const id = event.data?.id
  const standings = useQuery({ enabled: !!id, ...live, queryKey: ['public-standings', id], queryFn: async () =>
    unwrap(await supabase.from('public_event_standings').select('*').eq('event_id', id!).order('points', { ascending: false })) as Standing[] })
  const results = useQuery({ enabled: !!id, ...live, queryKey: ['scoreboard-results', id], queryFn: async () =>
    unwrap(await supabase.from('public_event_results').select('*').eq('event_id', id!).order('created_at', { ascending: false }).limit(60)) as Result[] })
  useEffect(() => { document.title = 'Scoreboard · UGA Arena'; return () => { document.title = 'UGA Arena' } }, [])

  // most gold medals, then silver and bronze, decides the order when points are equal
  const s = [...(standings.data ?? [])].sort((a, b) => Number(b.points) - Number(a.points) || b.golds - a.golds || b.silvers - a.silvers || b.bronzes - a.bronzes || a.team_name.localeCompare(b.team_name))
  const max = Math.max(1, ...s.map((x) => Number(x.points)))
  const latest = [...new Map((results.data ?? []).map((r) => [r.game_id, r.game])).entries()].slice(0, 3)
  const offline = standings.isError || results.isError

  if (event.isSuccess && !event.data) return <div className="flex min-h-screen items-center justify-center bg-ink text-3xl font-bold text-white">Event not found</div>
  return (
    <main className="flex min-h-screen flex-col gap-8 bg-ink p-6 text-white sm:p-10">
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="font-display text-4xl font-extrabold sm:text-6xl">{event.data?.name ?? 'Scoreboard'}</h1>
        <p className={`text-lg font-semibold ${offline ? 'text-red-400' : 'text-gold-400'}`} role="status">{offline ? 'No connection. Showing the last scores' : 'Live scores'}</p>
      </header>
      <div className="grid flex-1 gap-8 lg:grid-cols-[1.7fr_1fr]">
        <ol className="flex flex-col justify-around gap-4">
          {s.map((t) => (
            <li key={t.team_id} className="flex items-center gap-5">
              <span className="num w-12 text-right font-display text-4xl font-extrabold text-white/60 sm:text-5xl">{Number(t.points) ? 1 + s.filter((x) => Number(x.points) > Number(t.points)).length : '–'}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="truncate font-display text-2xl font-extrabold sm:text-4xl">{t.team_name}</span>
                  <span className="num shrink-0 text-lg text-white/70">🥇{t.golds} 🥈{t.silvers} 🥉{t.bronzes}</span>
                </div>
                <div className="mt-2 h-4 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${(Number(t.points) / max) * 100}%`, background: t.colour || '#1f6f4a' }} />
                </div>
              </div>
              <span className="num w-24 text-right font-display text-4xl font-extrabold text-gold-400 sm:text-6xl">{Number(t.points)}</span>
            </li>
          ))}
          {standings.isSuccess && !s.length && <li className="text-2xl text-white/70">Houses will appear here once they are set up.</li>}
        </ol>
        <section className="space-y-4">
          <h2 className="text-xl font-semibold text-white/70">Latest results</h2>
          {latest.map(([gameId, game]) => (
            <div key={gameId} className="rounded-[20px] bg-white/10 p-5">
              <p className="font-display text-2xl font-extrabold">{game}</p>
              <ol className="mt-3 space-y-1.5 text-lg">
                {(results.data ?? []).filter((r) => r.game_id === gameId).sort((a, b) => a.place - b.place).map((r) => (
                  <li key={r.place + r.winner} className="flex gap-3"><span>{['🥇', '🥈', '🥉'][r.place - 1]}</span>
                    <span className="min-w-0 flex-1 truncate">{r.winner}{r.house && <span className="text-white/60"> · {r.house}</span>}</span><span className="num text-white/70">{r.score}</span></li>))}
              </ol>
            </div>
          ))}
          {results.isSuccess && !latest.length && <p className="text-lg text-white/70">No results yet.</p>}
        </section>
      </div>
    </main>
  )
}
