import { useEffect, useRef } from 'react';

type NotificationsProps = {
  error: string;
  message: string;
  onDismissError: () => void;
  onDismissMessage: () => void;
};

export function Notifications({ error, message, onDismissError, onDismissMessage }: NotificationsProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const notifications = ref.current;
    if (!notifications) return;
    if (error || message) notifications.showPopover();
    else notifications.hidePopover();
  }, [error, message]);

  return (
    <div ref={ref} className="alerts" popover="manual" aria-live="polite">
      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>
          <button type="button" className="alert-dismiss" onClick={onDismissError} aria-label="Dismiss error">
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
      {message && (
        <div className="alert ok" role="status">
          <span>{message}</span>
          <button type="button" className="alert-dismiss" onClick={onDismissMessage} aria-label="Dismiss message">
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
    </div>
  );
}
