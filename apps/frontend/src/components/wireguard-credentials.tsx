import { useEffect, useRef, useState } from 'react';
import { Dialog } from './dialog';

export type WireGuardCredentialsValue = { privateKey: string; config: string };

export function WireGuardCredentials({ value, onClose }: { value: WireGuardCredentialsValue; onClose: () => void }) {
  const [downloaded, setDownloaded] = useState(false);
  const used = useRef(false);
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    []
  );

  function download() {
    if (used.current) return;
    used.current = true;
    setDownloaded(true);
    url.current = URL.createObjectURL(new Blob([value.config], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url.current;
    link.download = 'wireguard.conf';
    link.click();
    // Let the browser consume the URL before releasing it; unmount also releases it.
    setTimeout(() => {
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
    }, 1000);
  }

  return (
    <Dialog
      open
      title="Save your WireGuard credentials"
      submitLabel="Close and forget"
      onClose={onClose}
      onSubmit={onClose}
      showCancel={false}
    >
      <p>
        This private key is shown only now. After closing, lost credentials must be renewed. Save the configuration
        before closing.
      </p>
      <div className="form-field">
        <label htmlFor="wireguard-private-key">Private key</label>
        <input id="wireguard-private-key" readOnly value={value.privateKey} autoComplete="off" />
      </div>
      <button type="button" disabled={downloaded} onClick={download}>
        {downloaded ? 'Configuration downloaded' : 'Download configuration once'}
      </button>
    </Dialog>
  );
}
