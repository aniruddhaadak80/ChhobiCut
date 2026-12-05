import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw, RefreshCw } from 'lucide-react'
import { t } from '../i18n'
import { flushAutosave } from '../state/persist'
import { reloadForRestore } from '../resilience/session'
import { Button } from './ui'
import { cx } from '../lib/cx'

interface Props {
  children: ReactNode
  /** 'app' fills the screen; 'panel' is a compact card inside the editor. */
  scope?: 'app' | 'panel'
  /** Shown in the panel card ("Timeline", "Motion" ...). */
  name?: string
  /** Changing any of these clears the error (e.g. switching panel tabs). */
  resetKeys?: readonly unknown[]
  className?: string
  /** Render this instead of the crash card (e.g. `null` to hide a broken toolbar button). */
  fallback?: ReactNode
}

interface State {
  error: Error | null
  keys?: readonly unknown[]
}

const changed = (a: readonly unknown[] = [], b: readonly unknown[] = []) => a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]))

/**
 * Catches render errors so one broken panel never takes the whole editor down. The open
 * project is autosaved to IndexedDB first, then the user can retry the part that failed or
 * reload; after a reload the landing page offers the project back.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, keys: this.props.resetKeys }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (state.error && changed(props.resetKeys, state.keys)) return { error: null, keys: props.resetKeys }
    if (changed(props.resetKeys, state.keys)) return { keys: props.resetKeys }
    return null
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Save whatever the user had before anything else.
    try {
      flushAutosave()
    } catch {
      /* the save path itself may be what broke */
    }
    console.warn('[chhobicut] recovered from a render error', error, info.componentStack)
  }

  private reset = () => this.setState({ error: null })

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (this.props.fallback !== undefined) return this.props.fallback
    const app = this.props.scope === 'app'
    const detail = String(error.message || error.name || 'Error').slice(0, 300)
    return (
      <div
        role="alert"
        data-testid={app ? 'app-error' : 'panel-error'}
        className={cx(
          'flex flex-col items-center justify-center gap-3 text-center',
          app ? 'min-h-dvh bg-bg p-8 text-fg' : 'm-3 rounded-2xl border border-line bg-surface p-5 text-fg',
          this.props.className,
        )}
      >
        <AlertTriangle className={cx('text-sun', app ? 'size-10' : 'size-6')} aria-hidden="true" />
        <h2 className={cx('font-semibold', app ? 'text-2xl' : 'text-base')}>
          {app ? t('crash.app.title') : t('crash.panel.title', { name: this.props.name ?? t('crash.panel.part') })}
        </h2>
        <p className="max-w-md text-sm text-muted">{t('crash.body')}</p>
        <details className="max-w-md text-xs text-muted">
          <summary className="cursor-pointer">{t('crash.details')}</summary>
          <code className="mt-1 block break-words font-mono">{detail}</code>
        </details>
        <div className="flex flex-wrap justify-center gap-2">
          {!app && (
            <Button size="sm" variant="primary" onClick={this.reset} data-testid="error-retry">
              <RotateCcw className="size-4" aria-hidden="true" /> {t('crash.retry')}
            </Button>
          )}
          <Button size="sm" variant={app ? 'primary' : 'secondary'} onClick={reloadForRestore} data-testid="error-reload">
            <RefreshCw className="size-4" aria-hidden="true" /> {t('crash.reload')}
          </Button>
        </div>
      </div>
    )
  }
}
