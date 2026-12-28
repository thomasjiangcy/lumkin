for (const name of [
  "RTCPeerConnection",
  "webkitRTCPeerConnection",
  "WebTransport",
  "XSLTProcessor",
  "HTMLLinkElement",
])
  delete globalThis[name];
delete DOMImplementation.prototype.createDocument;
delete Element.prototype.setHTML;
delete ShadowRoot.prototype.setHTML;
delete Document.parseHTML;
{
  const { apply } = Reflect;
  const [toLowerCase, endsWith] = ["toLowerCase", "endsWith"].map((name) => String.prototype[name]);
  for (const [method, at] of [
    ["createElement", 0],
    ["createElementNS", 1],
  ]) {
    const make = Document.prototype[method];
    const value = function (...given) {
      const name = (given[at] = "" + given[at]);
      if (apply(endsWith, ":" + apply(toLowerCase, name, []), [":link"]))
        throw new Error("A nook can't use link elements.");
      return apply(make, this, given);
    };
    Object.defineProperty(Document.prototype, method, {
      value,
      writable: false,
      configurable: false,
    });
  }
}
