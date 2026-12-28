import { Component } from 'react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error('UI ErrorBoundary:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="chat">
          <div className="chat-inner">
            <div className="error-banner int-error" role="alert">
              <span>Something went wrong rendering this view.</span>
              <button
                type="button"
                className="btn-secondary btn-xs"
                onClick={() => this.setState({ error: null })}
              >
                Retry
              </button>
            </div>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
