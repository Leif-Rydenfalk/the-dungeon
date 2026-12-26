// Paints textures off the page.
import { paint } from './textures.js'

onmessage = ({ data: [name, rgb] }) => {
  const p = paint(name, rgb)
  postMessage([name, p], p ? [p.colour.buffer, p.rough.buffer, ...(p.normal ? [p.normal.buffer] : [])] : [])
}
