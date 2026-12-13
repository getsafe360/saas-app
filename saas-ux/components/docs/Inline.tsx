// components/docs/Inline.tsx
// Renders **bold**, `code` and [text](https://…) in documentation strings; no HTML.
import { Fragment, type ReactNode } from 'react';

export function Inline({ text }: { text: string }): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(part);
    if (link) return <a key={i} href={link[2]} rel="noopener">{link[1]}</a>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}
