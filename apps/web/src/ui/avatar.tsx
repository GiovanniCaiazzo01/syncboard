import { initials, personColor } from '../lib/person.ts';
import { cx } from './controls.tsx';

export function Avatar(props: {
  person: { id: string; name: string; avatarUrl?: string | null };
  className?: string;
}) {
  const { id, name, avatarUrl } = props.person;
  return (
    <span
      title={name}
      className={cx(
        'relative inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full text-[0.625rem] font-semibold text-white select-none',
        props.className,
      )}
      style={{ background: personColor(id) }}
    >
      <span aria-hidden>{initials(name)}</span>
      <span className="sr-only">{name}</span>
      {avatarUrl && (
        // On top of the initials, which stay visible when it cannot load offline.
        <img
          src={avatarUrl}
          alt=""
          className="absolute inset-0"
          onError={(event) => (event.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
