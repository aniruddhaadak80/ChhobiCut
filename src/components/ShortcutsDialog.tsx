import { MOD as mod } from '../app/palette'
import { useT } from '../i18n'
import { setUi, useUi } from '../state/store'
import { Dialog, Kbd } from './ui'


export function ShortcutsDialog() {
  const t = useT()
  const open = useUi((s) => s.dialog === 'shortcuts')
  const rows: [string[], string][] = [
    [[mod, 'K'], t('shortcuts.palette')],
    [['Space'], t('shortcuts.play')],
    [['←', '→'], t('shortcuts.seek')],
    [['J', 'L'], t('shortcuts.words')],
    [['Enter'], t('shortcuts.edit')],
    [['X'], t('shortcuts.cut')],
    [[mod, 'Z'], t('shortcuts.undo')],
    [[mod, 'E'], t('shortcuts.export')],
    [['1', '7'], t('shortcuts.panels')],
    [['?'], t('shortcuts.help')],
  ]
  return (
    <Dialog open={open} onClose={() => setUi({ dialog: null })} title={t('shortcuts.title')}>
      <ul className="divide-y divide-line">
        {rows.map(([keys, label]) => (
          <li key={label} className="flex items-center justify-between py-2.5 text-sm">
            <span className="text-muted">{label}</span>
            <span className="flex gap-1">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
