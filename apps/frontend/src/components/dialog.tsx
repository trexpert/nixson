import { type FormEvent, type ReactNode, useEffect, useRef } from 'react';
import { IconButton } from './icon-button';

type DialogProps = {
  open: boolean;
  title: string;
  children: ReactNode;
  className?: string;
  submitLabel?: string;
  submitDisabled?: boolean;
  submitDisabledTitle?: string;
  submitDanger?: boolean;
  dismissible?: boolean;
  showCancel?: boolean;
  closeOnBackdropClick?: boolean;
  onClose: () => void;
  onSubmit: () => void;
};

export function Dialog({
  open,
  title,
  children,
  className,
  submitLabel = 'Save',
  submitDisabled = false,
  submitDisabledTitle,
  submitDanger = false,
  dismissible = true,
  showCancel = dismissible,
  closeOnBackdropClick = false,
  onClose,
  onSubmit,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <dialog
      ref={ref}
      className={`dialog${className ? ` ${className}` : ''}`}
      onCancel={(event) => {
        if (!dismissible) event.preventDefault();
      }}
      onClick={(event) => {
        if (closeOnBackdropClick && event.target === event.currentTarget) onClose();
      }}
      onClose={onClose}
    >
      <form onSubmit={submit}>
        <div className="dialog-heading">
          <h2>{title}</h2>
          {dismissible && (
            <IconButton onClick={onClose} aria-label="Close dialog">
              <span aria-hidden="true">×</span>
            </IconButton>
          )}
        </div>
        <div className="dialog-body">{children}</div>
        <div className="dialog-actions">
          {showCancel && (
            <button type="button" className="subtle" onClick={onClose}>
              Cancel
            </button>
          )}
          <button
            type="submit"
            className={`primary${submitDanger ? ' danger' : ''}`}
            disabled={submitDisabled}
            title={submitDisabled ? submitDisabledTitle : undefined}
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
