// Code, links and URLs keep their text: a key there is part of something else.
const SKIP = /(```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\)|<[^>\s]+>|https?:\/\/\S+)/
// Not inside a branch name or path (feat/x-TT-12, TT-12-fix), and TT-12 is not the start of TT-123.
const KEY = /(?<![\w/.-])(TT-\d+)(?![\w-])/g

export const linkify = (markdown: string, site: string) =>
  markdown.split(SKIP).map((part, i) => (i % 2 ? part : part.replace(KEY, `[$1](${site}/browse/$1)`))).join('')

// `acli jira auth status` prints "Site: <name>.atlassian.net".
export const siteFrom = (status: string) => {
  const host = status.match(/^\s*Site:\s*(\S+)/m)?.[1]
  return host ? `https://${host}` : null
}
