export interface MathSegment {
  type: 'text' | 'inline-math' | 'block-math';
  content: string;
}

/**
 * Safely parses prose containing $$...$$ (display math) and $...$ (inline math)
 * into structured segments without HTML injection risks.
 */
export function parseMathSegments(input: string): MathSegment[] {
  if (!input) return [];

  const segments: MathSegment[] = [];
  // Match $$...$$ first, then $...$ (non-greedy, allowing multiline inside $$)
  const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        content: input.slice(lastIndex, match.index),
      });
    }

    if (match[1] !== undefined) {
      segments.push({
        type: 'block-math',
        content: match[1].trim(),
      });
    } else if (match[2] !== undefined) {
      segments.push({
        type: 'inline-math',
        content: match[2].trim(),
      });
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({
      type: 'text',
      content: input.slice(lastIndex),
    });
  }

  return segments;
}

export const MATH_SNIPPETS: { label: string; latex: string }[] = [
  { label: 'Pecahan', latex: '$\\frac{a}{b}$' },
  { label: 'Akar', latex: '$\\sqrt{x}$' },
  { label: 'Pangkat', latex: '$x^{2}$' },
  { label: 'Integral', latex: '$\\int_{a}^{b} f(x)\\,dx$' },
  { label: 'Sigma', latex: '$\\sum_{i=1}^{n} x_i$' },
  { label: 'Limit', latex: '$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$' },
  { label: 'Kuadrat ABC', latex: '$\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$' },
  { label: 'Reaksi Kimia', latex: '$\\text{2H}_2 + \\text{O}_2 \\rightarrow \\text{2H}_2\\text{O}$' },
];
