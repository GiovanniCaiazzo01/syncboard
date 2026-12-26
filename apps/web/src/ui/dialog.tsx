import { X } from 'lucide-react';
import { Dialog as Radix } from 'radix-ui';
import type { ReactNode } from 'react';
import { IconButton } from './controls.tsx';

export function Dialog(props: {
  title: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Radix.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Radix.Portal>
        <Radix.Overlay className="fixed inset-0 z-40 bg-black/35" />
        <Radix.Content
          {...(props.description ? {} : { 'aria-describedby': undefined })}
          className="fixed top-[12vh] left-1/2 z-40 max-h-[76vh] w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 animate-pop overflow-y-auto rounded-xl border border-line bg-raised p-5 shadow-pop"
        >
          <div className="mb-1 flex items-start justify-between gap-4">
            <Radix.Title className="text-lg font-semibold">{props.title}</Radix.Title>
            <Radix.Close asChild>
              <IconButton label="Close">
                <X size={16} />
              </IconButton>
            </Radix.Close>
          </div>
          {props.description && (
            <Radix.Description className="mb-4 text-soft">{props.description}</Radix.Description>
          )}
          {props.children}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
