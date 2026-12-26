import type { ComponentProps, ReactNode } from 'react';
import { Tooltip } from 'radix-ui';

export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ');

type Tone = 'primary' | 'plain' | 'quiet' | 'danger';

const TONES: Record<Tone, string> = {
  primary: 'bg-ink text-canvas hover:opacity-85 active:opacity-75',
  plain: 'border border-line bg-raised hover:bg-hover active:border-line-strong',
  quiet: 'hover:bg-hover active:bg-line',
  danger: 'border border-line bg-raised text-danger hover:bg-danger-tint',
};

export function Button({
  tone = 'plain',
  className,
  type = 'button',
  ...props
}: ComponentProps<'button'> & { tone?: Tone }) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 font-medium whitespace-nowrap transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50',
        TONES[tone],
        className,
      )}
      {...props}
    />
  );
}

/** An icon needs a name: it is the accessible label and the tooltip. */
export function IconButton({
  label,
  shortcut,
  children,
  className,
  ...props
}: ComponentProps<'button'> & { label: string; shortcut?: string }) {
  return (
    <Hint text={label} {...(shortcut ? { shortcut } : {})}>
      <button
        type="button"
        aria-label={label}
        className={cx(
          'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-soft transition-colors duration-150 hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-select aria-pressed:text-ink pointer-coarse:size-9',
          className,
        )}
        {...props}
      >
        {children}
      </button>
    </Hint>
  );
}

export function Hint(props: { text: string; shortcut?: string; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{props.children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={5}
          collisionPadding={8}
          className="z-50 flex animate-pop items-center gap-2 rounded-md bg-ink px-2 py-1 text-xs text-canvas"
        >
          {props.text}
          {props.shortcut && <kbd className="font-sans opacity-70">{props.shortcut}</kbd>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function TextInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cx(
        'h-8 w-full rounded-md border border-line-strong bg-raised px-2.5 transition-colors hover:border-soft focus-visible:border-focus focus-visible:outline-1 focus-visible:outline-offset-0 aria-invalid:border-danger',
        className,
      )}
      {...props}
    />
  );
}

export const menuContent =
  'z-50 min-w-44 animate-pop rounded-lg border border-line bg-raised p-1 shadow-pop';
export const menuItem =
  'flex h-8 items-center gap-2 rounded-md px-2 outline-none select-none data-highlighted:bg-hover data-disabled:opacity-50 pointer-coarse:h-10';
