import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '../ds'

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI boundary caught an error:', error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 32, maxWidth: 640, margin: '0 auto' }}>
          <div className="panel stack">
            <h1 className="panel-title">页面遇到异常，请刷新重试</h1>
            <p className="small muted" style={{ margin: 0 }}>
              {this.state.error.message || '发生未知渲染错误'}
            </p>
            <div className="row">
              <Button onClick={() => this.setState({ error: null })} variant="secondary">
                返回继续浏览
              </Button>
              <Button onClick={() => window.location.reload()}>刷新页面</Button>
            </div>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
