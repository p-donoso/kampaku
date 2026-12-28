/** Extract plain text from markup without treating the result as safe HTML. */
export function markupText(input: string, options: { separator?: string; omitScripts?: boolean } = {}): string {
  const parts: string[] = [];
  let hidden: string | undefined;
  let cursor = 0;
  while (cursor < input.length) {
    const start = input.indexOf("<", cursor);
    if (start < 0) {
      if (!hidden) parts.push(input.slice(cursor));
      break;
    }
    if (!hidden) parts.push(input.slice(cursor, start));
    if (input.startsWith("<!--", start)) {
      const end = input.indexOf("-->", start + 4);
      cursor = end < 0 ? input.length : end + 3;
      continue;
    }
    const name = /^\/?([A-Za-z][\w:-]*)/.exec(input.slice(start + 1));
    if (!name && input[start + 1] !== "!" && input[start + 1] !== "?") {
      if (!hidden) parts.push("<");
      cursor = start + 1;
      continue;
    }
    let quote = "";
    let end = start + 1;
    for (; end < input.length; end++) {
      const char = input[end];
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") break;
    }
    if (end === input.length) break;
    const tag = name?.[1].toLowerCase();
    const closing = input[start + 1] === "/";
    if (options.omitScripts && tag && (tag === "script" || tag === "style")) {
      if (closing && hidden === tag) hidden = undefined;
      else if (!closing && !hidden) hidden = tag;
    }
    if (!hidden) parts.push(options.separator ?? "");
    cursor = end + 1;
  }
  return parts.join("");
}
