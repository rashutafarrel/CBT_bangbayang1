import React, { useMemo } from 'react';
import katex from 'katex';
import { parseMathSegments } from '../../utils/katex-utils';
import { containsArabic } from '../../utils/text';

interface MathRendererProps {
  text: string;
  className?: string;
}

export const MathRenderer: React.FC<MathRendererProps> = ({ text, className = '' }) => {
  const segments = useMemo(() => parseMathSegments(text), [text]);

  return (
    <span className={`leading-relaxed break-words ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.type === 'text') {
          return (
            <React.Fragment key={idx}>
              {seg.content.split('\n').map((line, lineIdx, arr) => (
                <React.Fragment key={lineIdx}>
                  {containsArabic(line) ? (
                    <span className="font-arabic" dir="auto">{line}</span>
                  ) : line}
                  {lineIdx < arr.length - 1 && <br />}
                </React.Fragment>
              ))}
            </React.Fragment>
          );
        }

        try {
          const html = katex.renderToString(seg.content, {
            displayMode: seg.type === 'block-math',
            throwOnError: false,
            strict: false,
            trust: false,
          });
          return seg.type === 'block-math' ? (
            <span
              key={idx}
              className="block my-3 overflow-x-auto py-1 text-inherit"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <span
              key={idx}
              className="inline-block align-middle mx-0.5 text-inherit"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          return (
            <code
              key={idx}
              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono text-sm"
            >
              {seg.content}
            </code>
          );
        }
      })}
    </span>
  );
};
