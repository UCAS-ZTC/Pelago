// Locked-down `srcDoc` generator for Pelago Sandboxed Generative UI Widgets with smooth DOM morph streaming.
import { buildWidgetThemeCss, type GenerativeWidgetThemeSnapshot } from './generative-widget-theme'

export const GENERATIVE_WIDGET_SANDBOX_ATTR = 'allow-scripts' as const

export const GENERATIVE_WIDGET_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';"

function escapeScriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

/**
 * Builds an isolated HTML `srcDoc` designed strictly for `<iframe sandbox="allow-scripts">` (NO `allow-same-origin`).
 * Supports incremental streaming DOM morphing & live Nebula Aura theme updates via `postMessage`.
 */
export function buildGenerativeWidgetSrcDoc(options: {
  initialHtml: string
  theme: GenerativeWidgetThemeSnapshot
  channelToken: string
  isStreaming?: boolean
}): string {
  const themeCss = buildWidgetThemeCss(options.theme)
  const initialJson = escapeScriptSafeJson(options.initialHtml)
  const tokenJson = escapeScriptSafeJson(options.channelToken)
  const initialFinalLiteral = options.isStreaming ? 'false' : 'true'

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${GENERATIVE_WIDGET_CSP}" />
<style id="pelago-theme-tokens">${themeCss}</style>
<style>
#pelago-widget-root { padding: 12px; box-sizing: border-box; overflow-x: auto; }
</style>
</head>
<body>
<div id="pelago-widget-root"></div>
<script>
(function () {
  'use strict';
  var CHANNEL_TOKEN = ${tokenJson};
  var root = document.getElementById('pelago-widget-root');
  var themeEl = document.getElementById('pelago-theme-tokens');

  function morphChildren(fromParent, toParent) {
    var fromNodes = Array.prototype.slice.call(fromParent.childNodes);
    var toNodes = Array.prototype.slice.call(toParent.childNodes);
    var max = Math.max(fromNodes.length, toNodes.length);
    for (var i = 0; i < max; i += 1) {
      var fromNode = fromNodes[i];
      var toNode = toNodes[i];
      if (!toNode && fromNode) {
        fromParent.removeChild(fromNode);
      } else if (toNode && !fromNode) {
        fromParent.appendChild(toNode.cloneNode(true));
      } else if (fromNode && toNode) {
        morphNode(fromNode, toNode);
      }
    }
  }

  function morphNode(fromNode, toNode) {
    if (fromNode.nodeType !== toNode.nodeType || fromNode.nodeName !== toNode.nodeName) {
      fromNode.parentNode.replaceChild(toNode.cloneNode(true), fromNode);
      return;
    }
    if (fromNode.nodeType === 3) {
      if (fromNode.nodeValue !== toNode.nodeValue) {
        fromNode.nodeValue = toNode.nodeValue;
      }
      return;
    }
    if (fromNode.nodeType === 1) {
      var fromAttrs = fromNode.attributes;
      var toAttrs = toNode.attributes;
      for (var i = fromAttrs.length - 1; i >= 0; i -= 1) {
        var attrName = fromAttrs[i].name;
        if (!toNode.hasAttribute(attrName)) {
          fromNode.removeAttribute(attrName);
        }
      }
      for (var j = 0; j < toAttrs.length; j += 1) {
        var nextAttr = toAttrs[j];
        if (fromNode.getAttribute(nextAttr.name) !== nextAttr.value) {
          fromNode.setAttribute(nextAttr.name, nextAttr.value);
        }
      }
      morphChildren(fromNode, toNode);
    }
  }

  function executeInlineScripts(container) {
    var scripts = container.querySelectorAll('script');
    for (var i = 0; i < scripts.length; i += 1) {
      var oldScript = scripts[i];
      if (oldScript.getAttribute('data-pelago-ran') === '1') continue;
      var fresh = document.createElement('script');
      fresh.setAttribute('data-pelago-ran', '1');
      fresh.textContent = oldScript.textContent || '';
      oldScript.parentNode.replaceChild(fresh, oldScript);
    }
  }

  function reportHeight() {
    var h = Math.max(80, Math.ceil(document.documentElement.scrollHeight || root.scrollHeight || 120));
    try {
      window.parent.postMessage({ type: 'pelago-widget:resize', token: CHANNEL_TOKEN, height: h }, '*');
    } catch (_) {}
  }

  function applyHtml(htmlText, isFinal) {
    var tpl = document.createElement('template');
    tpl.innerHTML = String(htmlText || '');
    morphChildren(root, tpl.content);
    if (isFinal) {
      executeInlineScripts(root);
    }
    reportHeight();
  }

  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent) return;
    var data = ev && ev.data;
    if (!data || typeof data !== 'object' || data.token !== CHANNEL_TOKEN) return;
    if (data.type === 'pelago-widget:update') {
      applyHtml(data.html, Boolean(data.isFinal));
    } else if (data.type === 'pelago-widget:theme' && typeof data.css === 'string' && themeEl) {
      themeEl.textContent = data.css;
    }
  });

  applyHtml(${initialJson}, ${initialFinalLiteral});
})();
</script>
</body>
</html>`
}
