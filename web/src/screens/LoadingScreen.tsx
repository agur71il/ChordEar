import { OpeningSong } from '../components/OpeningSong'

interface Props {
  title: string
  artist: string
  onCancel: () => void
}

/** A song is known (recognized by the mic, recent, favorite, typed name): its lyrics and chords are looked up. */
export function LoadingScreen({ title, artist, onCancel }: Props) {
  return (
    <main className="screen loading-song">
      <OpeningSong title={title} artist={artist} onCancel={onCancel} overlay={false} />
    </main>
  )
}
