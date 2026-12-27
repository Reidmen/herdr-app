// The link in a Sign in request. The text is whatever a program sent, so only
// a plain https address is offered, and the person reads its host first.

// { url, host }, or null. Refused: any other scheme, a name before "@" (it
// hides the real host), and a host that is not plain ASCII (a look-alike).
export function signInLink(message) {
  const found = /(?:^|[\s<("'`])(https:\/\/[!#-;=?-~]+)(?=$|[\s>)"'`])/.exec(message ?? "");
  if (!found) return null;
  let url = found[1].replace(/[.,;:!?]+$/, "");
  // A bracket around the link is not part of it.
  while (url.endsWith(")") && url.split(")").length > url.split("(").length) url = url.slice(0, -1).replace(/[.,;:!?]+$/, "");
  const authority = url.slice("https://".length).split(/[/?#]/)[0];
  const host = /^((?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z0-9-]{2,})(?::\d{1,5})?$/.exec(authority)?.[1];
  return host ? { url, host: host.toLowerCase() } : null;
}
