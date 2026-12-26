// Accessibility tree snapshot across main document, same-origin iframes, OOPIFs, and open Shadow DOM.
// Assigns stable element refs (e1, e2, ...) and finds elements safely by ref or CSS selector.

import { evaluate, fault, read, resolve, send } from "./cdp.js";

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "switch",
  "slider",
  "spinbutton",
  "treeitem",
  "textarea",
  "ComboBox",
  "PopUpButton",
  "MenuListPopup",
  "DisclosureTriangle",
  "columnheader",
]);

const TRANSPARENT_ROLES = new Set([
  "generic",
  "none",
  "presentation",
  "GenericContainer",
  "Section",
  "LayoutTable",
  "LayoutTableRow",
  "LayoutTableCell",
  "Div",
  "Span",
  "Pre",
  "LabelText",
  "group",
  "paragraph",
  "Paragraph",
]);

const SKIP_ROLES = new Set(["InlineTextBox", "LineBreak", "ListMarker"]);
const STATES = [
  "checked",
  "selected",
  "expanded",
  "pressed",
  "disabled",
  "required",
  "invalid",
  "focused",
  "readonly",
];

// Walks both light DOM and open Shadow DOM roots to find custom clickable widgets.
const SHADOW_AWARE_CLICKABLES_EXPR = `(() => {
  const INTER = 'a,button,input,select,textarea,summary,label,[role],[contenteditable=""],[contenteditable="true"]';
  const out = [];
  const visitRoot = (root, depth) => {
    if (!root || depth > 8 || out.length >= 250) return;
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length && out.length < 250; i++) {
      const el = all[i];
      if (el.shadowRoot) visitRoot(el.shadowRoot, depth + 1);
      if (el.closest && el.closest(INTER)) continue;
      const cs = getComputedStyle(el);
      if (cs.cursor !== 'pointer' && !el.hasAttribute('onclick')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || cs.visibility === 'hidden') continue;
      out.push(el);
    }
  };
  visitRoot(document.body || document, 0);
  return out;
})()`;

async function collectShadowClickables(t) {
  const ids = new Set();
  try {
    const remote = await evaluate(t, SHADOW_AWARE_CLICKABLES_EXPR, "pelago-snap");
    if (!remote || !remote.objectId) return ids;
    const props = await send(t.tabId, "Runtime.getProperties", {
      objectId: remote.objectId,
      ownProperties: true,
    });
    await Promise.all(
      (props.result || [])
        .filter((p) => /^\d+$/.test(p.name) && p.value && p.value.objectId)
        .map(async (p) => {
          try {
            const desc = await send(t.tabId, "DOM.describeNode", {
              objectId: p.value.objectId,
            });
            if (desc.node?.backendNodeId) ids.add(desc.node.backendNodeId);
          } catch {}
        })
    );
  } catch {} finally {
    void send(t.tabId, "Runtime.releaseObjectGroup", { objectGroup: "pelago-snap" }).catch(
      () => {}
    );
  }
  return ids;
}

async function collectChildFrames(t) {
  const out = new Map();
  const seen = new Set();
  let remaining = 24;

  const walkFrameTree = async (sid, depth) => {
    if (depth > 4) return;
    let tree;
    try {
      tree = (await send(t.tabId, "Page.getFrameTree", {}, sid)).frameTree;
    } catch {
      return;
    }
    const children = [];
    const gather = (node) => {
      for (const child of node.childFrames || []) {
        children.push(child.frame);
        gather(child);
      }
    };
    gather(tree);

    for (const [, meta] of t.frameOf) {
      if ((meta.parent || undefined) === sid && !children.some((c) => c.id === meta.frame)) {
        children.push({ id: meta.frame });
      }
    }

    await Promise.all(
      children.map(async (frame) => {
        if (seen.has(frame.id) || remaining <= 0) return;
        let ownerBackend;
        try {
          ownerBackend = (
            await send(t.tabId, "DOM.getFrameOwner", { frameId: frame.id }, sid)
          ).backendNodeId;
        } catch {
          return;
        }
        if (seen.has(frame.id) || remaining <= 0) return;
        seen.add(frame.id);
        remaining -= 1;
        const key = `${sid || ""}:${ownerBackend}`;
        const childSid = t.children.get(frame.id);
        try {
          if (childSid) {
            const { nodes } = await send(t.tabId, "Accessibility.getFullAXTree", {}, childSid);
            out.set(key, { nodes, sid: childSid, frame: frame.id });
            await walkFrameTree(childSid, depth + 1);
          } else {
            const { nodes } = await send(
              t.tabId,
              "Accessibility.getFullAXTree",
              { frameId: frame.id },
              sid
            );
            out.set(key, { nodes, sid, frame: frame.id });
          }
        } catch {
          out.set(key, null);
        }
      })
    );
  };

  await walkFrameTree(undefined, 0);
  return out;
}

const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const axVal = (field) =>
  field && field.value !== undefined && field.value !== null ? String(field.value) : "";

export async function takeSnapshot(t, opts = {}) {
  const [{ nodes }, clickables, innerFrames, pageInfo] = await Promise.all([
    send(t.tabId, "Accessibility.getFullAXTree"),
    collectShadowClickables(t),
    collectChildFrames(t),
    read(t, "[location.href, document.title]").catch(() => ["", ""]),
  ]);
  const [url, title] = pageInfo;
  const docKey = String(url || "").split("#")[0];
  if (docKey !== t.doc) {
    t.doc = docKey;
    t.keys = new Map();
    t.next = 1;
  }

  const refs = new Map();
  const occurrence = new Map();
  const lines = [];
  let interactiveCount = 0;
  let currentSid;
  let currentFrame;

  const indexNodes = (list) => {
    const map = new Map();
    for (const n of list || []) map.set(n.nodeId, n);
    return map;
  };

  const assignRef = (role, name, backend) => {
    const base = `${role}|${name}`;
    const nth = occurrence.get(base) || 0;
    occurrence.set(base, nth + 1);
    const key = `${base}|${nth}`;
    let ref = t.keys.get(key);
    if (!ref || refs.has(ref)) {
      ref = `e${t.next++}`;
      t.keys.set(key, ref);
    }
    refs.set(ref, {
      backend,
      role,
      name,
      key,
      ...(currentSid ? { sid: currentSid } : {}),
      ...(currentFrame ? { frame: currentFrame } : {}),
    });
    return ref;
  };

  const walk = (byId, node, depth, ancestorName) => {
    if (!node || depth > 50) return;
    const role = axVal(node.role);
    if (SKIP_ROLES.has(role)) return;
    if (node.ignored || role === "RootWebArea" || role === "WebArea") {
      for (const cid of node.childIds || []) walk(byId, byId.get(cid), depth, ancestorName);
      return;
    }

    const name = clip(axVal(node.name).replace(/\s+/g, " ").trim(), 200);
    if (role === "StaticText") {
      if (!name || (ancestorName && ancestorName.includes(name))) return;
      if (!opts.interactive) lines.push(`${"  ".repeat(depth)}- text: ${clip(name, 400)}`);
      return;
    }

    const backend = node.backendDOMNodeId;
    const frameKey = `${currentSid || ""}:${backend}`;
    const isCustomClick = Boolean(backend && !currentSid && !currentFrame && clickables.has(backend));
    const props = {};
    for (const prop of node.properties || []) props[prop.name] = prop.value?.value;
    const actionable =
      INTERACTIVE_ROLES.has(role) || isCustomClick || Boolean(props.focusable && props.editable);

    if (TRANSPARENT_ROLES.has(role) && !name && !actionable) {
      if (backend && innerFrames.has(frameKey)) {
        renderFrame(frameKey, depth);
        return;
      }
      for (const cid of node.childIds || []) walk(byId, byId.get(cid), depth, ancestorName);
      return;
    }

    if (role === "Iframe" || role === "iframe") {
      lines.push(`${"  ".repeat(depth)}- iframe${name ? ` ${JSON.stringify(name)}` : ""}`);
      if (backend && innerFrames.has(frameKey)) renderFrame(frameKey, depth + 1);
      return;
    }

    const shownRole = isCustomClick && TRANSPARENT_ROLES.has(role) ? "clickable" : role;
    let line = `- ${shownRole}${name ? ` ${JSON.stringify(name)}` : ""}`;
    const stateTags = [];
    for (const s of STATES) {
      if (props[s] === true || props[s] === "true") stateTags.push(s);
    }
    if (props.level && role === "heading") stateTags.unshift(`level=${props.level}`);
    if (stateTags.length) line += ` [${stateTags.join(", ")}]`;
    if (actionable && backend && !props.disabled) {
      line += ` [ref=${assignRef(shownRole, name, backend)}]`;
      interactiveCount += 1;
    }
    const value = axVal(node.value);
    if (value && value !== name) line += `: ${JSON.stringify(clip(value, 300))}`;
    if (!opts.interactive || line.includes("[ref=") || role === "heading") {
      lines.push(`${"  ".repeat(depth)}${line}`);
    }
    const nextAncestor = name ? (ancestorName ? `${ancestorName}\n${name}` : name) : ancestorName;
    for (const cid of node.childIds || []) {
      walk(byId, byId.get(cid), opts.interactive ? depth : depth + 1, nextAncestor);
    }
  };

  const renderFrame = (frameKey, depth) => {
    const child = innerFrames.get(frameKey);
    if (!child) {
      lines.push(
        `${"  ".repeat(depth)}- (cross-origin iframe unavailable to accessibility tree; use screenshot)`
      );
      return;
    }
    const prev = [currentSid, currentFrame];
    [currentSid, currentFrame] = [child.sid, child.frame];
    try {
      const byId = indexNodes(child.nodes);
      walk(byId, child.nodes.find((n) => !n.parentId) || child.nodes[0], depth, "");
    } finally {
      [currentSid, currentFrame] = prev;
    }
  };

  let targetList = nodes || [];
  let root = targetList.find((n) => !n.parentId) || targetList[0];
  if (opts.ref) {
    const refEntry = t.refs.get(opts.ref);
    const childFrame =
      refEntry && (refEntry.sid || refEntry.frame)
        ? [...innerFrames.values()].find(
            (f) => f && f.sid === refEntry.sid && f.frame === refEntry.frame
          )
        : null;
    if (childFrame) {
      targetList = childFrame.nodes;
      [currentSid, currentFrame] = [childFrame.sid, childFrame.frame];
    }
    const matched = refEntry && targetList.find((n) => n.backendDOMNodeId === refEntry.backend);
    if (!matched) {
      throw fault("STALE_REF", `Ref ${opts.ref} is no longer on the page. Take a new snapshot.`);
    }
    root = matched;
  }

  walk(indexNodes(targetList), root, 0, "");
  [currentSid, currentFrame] = [undefined, undefined];

  if (opts.ref) {
    for (const [k, v] of refs) t.refs.set(k, v);
  } else {
    t.refs = refs;
  }

  // Fresh snapshot clears any prior OUTCOME_UNKNOWN retry lock on this tab.
  t.lastOutcomeUnknown = null;

  const maxChars = Math.min(Number(opts.maxChars) || 40_000, 200_000);
  const fullText = lines.join("\n");
  const body =
    fullText.length > maxChars
      ? `${fullText.slice(0, maxChars)}\n... (truncated at ${maxChars} chars)`
      : fullText;
  return { url, title, text: body, count: refs.size, interactive: interactiveCount };
}

/** Resolves a ref (e.g. e3) or CSS selector to an element object in Pelago's isolated world. */
export async function findElement(t, refOrSelector) {
  const raw = String(refOrSelector || "").trim();
  const refMatch = /^(?:ref=)?(e\d+)$/i.exec(raw);
  if (!refMatch) {
    if (!raw) throw fault("BAD_ARGS", "A ref (e.g. e3) or CSS selector is required.");
    const count = await read(
      t,
      `(() => { try { return document.querySelectorAll(${JSON.stringify(raw)}).length } catch { return -1 } })()`
    );
    if (count < 0) throw fault("BAD_ARGS", `"${raw}" is not a valid ref or CSS selector.`);
    if (count === 0) {
      throw fault("UNACTIONABLE", `No element matches "${raw}". Take a snapshot and use a ref.`);
    }
    const obj = await evaluate(
      t,
      `(() => { const all = [...document.querySelectorAll(${JSON.stringify(raw)})]; return all.find((el) => el.getClientRects().length) || all[0]; })()`,
      "pelago-act"
    );
    const { node } = await send(t.tabId, "DOM.describeNode", { objectId: obj.objectId });
    return {
      ref: raw,
      backend: node.backendNodeId,
      role: node.localName || "element",
      name: "",
      objectId: obj.objectId,
    };
  }

  const ref = refMatch[1].toLowerCase();
  const entry = t.refs.get(ref);
  if (!entry) {
    throw fault("STALE_REF", `Ref ${ref} is not in the latest snapshot. Take a fresh snapshot.`);
  }
  const obj = await resolve(t, entry.backend, entry);
  const connected = await send(
    t.tabId,
    "Runtime.callFunctionOn",
    {
      objectId: obj.objectId,
      functionDeclaration: "function() { return Boolean(this && this.isConnected); }",
      returnByValue: true,
    },
    entry.sid
  );
  if (!connected.result?.value) {
    throw fault("STALE_REF", `Ref ${ref} was detached from the DOM. Take a fresh snapshot.`);
  }
  return { ...entry, ref, objectId: obj.objectId };
}
