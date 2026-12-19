// Keep partial password matches between PTY chunks so echoed input cannot leak through SSE replay.
export function secretOutput(secrets) {
  let pending = '';
  return (text, final = false) => {
    pending += text;
    let output = '';
    const values = [...secrets].filter(Boolean).sort((a, b) => b.length - a.length);
    while (pending) {
      if (!final && values.some((value) => value.length > pending.length && value.startsWith(pending))) break;
      const match = values.find((value) => pending.startsWith(value));
      if (match) {
        output += '[redacted]';
        pending = pending.slice(match.length);
      } else if (values.some((value) => value.startsWith(pending))) {
        if (final) {
          output += '[redacted]';
          pending = '';
        }
        break;
      } else {
        output += pending[0];
        pending = pending.slice(1);
      }
    }
    return output;
  };
}
