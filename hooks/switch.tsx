// A switch's click area (Sync with Runenir, Hide Names).  The switch itself
// (Runenir's, drawn as an SVG by the History pane: switchSvg in look.ts) can't
// take a click: the pane draws SVGs in a frame that runs no scripts, and the
// app gives mods no switch element.  So this invisible region lies over it,
// catches the click (and, once clicked, Space or Return), and posts the new
// value to the hooks module as a `ui.message`; the Client's key says which
// switch it is.  The hooks module saves it and redraws the switch.
//
// shortcut: a drawn control, so Tab does not reach it and a screen reader
// reads the switch's label ("Sync with Runenir: On"), not "switch, on".
// `/manapool theme sync on|off` and `/manapool names hide|show` are the
// keyboard routes.  Upgrade to the app's own switch element if mods ever get one.
import type { ClientModule } from 'claude-code'

// on: the saved value, handed in by the hooks module on each redraw.
type Props = { on: boolean }

const SwitchArea: ClientModule<Props, { on: boolean }> = (props, s) => {
  const { Box } = s.elements
  if (s.state === undefined) {
    // Listeners once, on the first draw.  `s.state` (set below) holds the
    // value the last draw showed, read when the click lands.
    const flip = () => s.post({ on: !(s.state?.on ?? props.on) })
    s.onPointer(e => { if (e.type === 'up' && e.button === 'left') flip() })
    s.onKey(e => { if (e.key === ' ' || e.key === 'return') flip() })
  }
  if (s.state?.on !== props.on) s.setState({ on: props.on })
  return <Box width="100%" height="100%" />
}

export default SwitchArea
