import { Link } from 'react-router-dom';
import { MAIL } from '../../lib/ko/mail';
import { splitMailLinks } from '../../lib/mailLinks';

/** 메일 글에서 웹 주소는 새 탭 링크로, 같은 도시의 카드 번호는 카드 화면 링크로. */
export function MailLinkedText({ text, beadPrefix }: { text: string; beadPrefix: string | null }) {
  return (
    <>
      {splitMailLinks(text, beadPrefix).map((part, i) => {
        if (part.kind === 'url') {
          return (
            <a
              key={i}
              href={part.href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-accent underline underline-offset-2 hover:opacity-80"
            >
              {part.text}
            </a>
          );
        }
        if (part.kind === 'bead') {
          return (
            <Link
              key={i}
              to={`/beads?bead=${encodeURIComponent(part.id)}`}
              title={MAIL.openCard(part.id)}
              className="font-mono text-accent underline decoration-dotted underline-offset-2 hover:opacity-80"
            >
              {part.text}
            </Link>
          );
        }
        return <span key={i}>{part.text}</span>;
      })}
    </>
  );
}
