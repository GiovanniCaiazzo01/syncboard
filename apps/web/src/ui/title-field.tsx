import { useEffect, useRef, useState, type ComponentProps } from 'react';

const COMMIT_DELAY_MS = 500;

/**
 * A title shared with others. It is committed when typing pauses, not per
 * keystroke: titles are replaced as a whole, so each commit can override
 * somebody else's. While it is being edited, remote changes do not disturb it.
 */
export function TitleField({
  value,
  onCommit,
  allowEmpty = false,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & {
  value: string;
  onCommit: (value: string) => void;
  allowEmpty?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<{ timer: number; commit: () => void } | null>(null);

  const flush = () => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    pending.current.commit();
    pending.current = null;
  };
  // Closing the panel or following a link must not drop the last keystrokes.
  useEffect(() => flush, []);

  const change = (text: string) => {
    setDraft(text);
    if (pending.current) clearTimeout(pending.current.timer);
    const commit = () => {
      if (allowEmpty || text.trim() !== '') onCommit(text);
    };
    pending.current = { commit, timer: window.setTimeout(flush, COMMIT_DELAY_MS) };
  };

  return (
    <input
      {...props}
      value={draft ?? value}
      onChange={(event) => change(event.target.value)}
      onBlur={() => {
        flush();
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
        props.onKeyDown?.(event);
      }}
    />
  );
}
