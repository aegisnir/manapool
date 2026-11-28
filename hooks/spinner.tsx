// The band's refresh spinner in a terminal: a small region (a `Client`) that
// turns on its own clock.  The band used to turn it by redrawing itself about
// 6 times a second, and every redraw replaced the band's buttons, so a click
// that landed between two frames did nothing.  Here only this one cell redraws,
// and the buttons beside it stay put.  The desktop app draws an animated SVG
// instead (SPIN_SVG in register.tsx), which needs no redraws at all.
import type { ClientModule } from 'claude-code'

const FR = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'

const Spinner: ClientModule<null, { f: number }> = (_props, s) => {
  const { Text } = s.elements
  if (s.state === undefined) {
    // Start the clock once, on the first draw.  The frame lives in this
    // closure; setState only asks for the next draw.  The region (and with it
    // the timer) goes away when the refresh ends and the band drops it.
    let f = 0
    s.every(160, () => { f = (f + 1) % FR.length; s.setState({ f }) })
    s.setState({ f })
  }
  // Reduce Motion holds the first frame.
  const f = s.isMotionReduced ? 0 : (s.state?.f ?? 0)
  return <Text dimColor>{FR[f]}</Text>
}

export default Spinner
