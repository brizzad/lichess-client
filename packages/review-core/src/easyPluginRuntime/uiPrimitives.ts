/**
 * Easy Plugin API runtime (part 2 of 6): Page-level helpers shared by every plugin: synth tones, toasts, prompt/confirm/custom
 * modals and the floating button trays.
 * Concatenated in order by buildEasyPluginApiRuntimeScript() in ../easyPluginApi.ts.
 */
export function buildEasyRuntimeUiPrimitivesSource(): string {
  return `  let sharedAudioCtx = null;

  function playTone(kind) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtx();
      }
      const ctx = sharedAudioCtx;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const notes =
        kind === 'bell' ? [523.25, 659.25] :
        kind === 'alert' ? [440, 349.23] :
        kind === 'soft' ? [392] :
        [523.25, 659.25, 783.99]; // chime default

      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.35);
      });
    } catch {}
  }

  function getToastContainer() {
    let el = document.getElementById('lc-easy-toast-stack');
    if (!el) {
      el = document.createElement('div');
      el.id = 'lc-easy-toast-stack';
      el.style.cssText =
        'position:fixed;right:18px;top:64px;z-index:2147483646;display:flex;flex-direction:column;gap:8px;max-width:340px;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;';
      document.body?.appendChild(el);
    }
    return el;
  }

  function showToast(message, opts) {
    const duration = (opts && typeof opts.duration === 'number') ? opts.duration : 3500;
    const color = (opts && typeof opts.color === 'string') ? opts.color : '#81b64c';
    const stack = getToastContainer();
    const toast = document.createElement('div');
    toast.style.cssText =
      'pointer-events:auto;background:#262421;color:#ececec;border:1px solid ' + color +
      ';border-left:4px solid ' + color +
      ';border-radius:8px;padding:10px 14px;font-size:13px;line-height:1.4;box-shadow:0 8px 24px rgba(0,0,0,0.45);';
    toast.textContent = String(message);
    stack.appendChild(toast);
    const tid = setTimeout(() => toast.remove(), Math.max(800, duration));
    toast.addEventListener('click', () => { clearTimeout(tid); toast.remove(); });
    return () => { clearTimeout(tid); toast.remove(); };
  }

  function showPromptModal(title, message, defaultValue) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
      const box = document.createElement('div');
      box.style.cssText =
        'width:min(440px,92vw);background:#262421;border:1px solid #3a3733;border-radius:10px;padding:18px;color:#ececec;box-shadow:0 16px 40px rgba(0,0,0,0.6);';
      const h = document.createElement('h3');
      h.style.cssText = 'margin:0 0 8px 0;font-size:16px;';
      h.textContent = String(title || 'Input');
      const p = document.createElement('p');
      p.style.cssText = 'margin:0 0 12px 0;font-size:13px;color:#bababa;';
      p.textContent = String(message || '');
      const input = document.createElement('input');
      input.type = 'text';
      input.value = defaultValue ? String(defaultValue) : '';
      input.style.cssText =
        'width:100%;box-sizing:border-box;padding:9px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:14px;margin-bottom:14px;';
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #3a3733;background:#302e2b;color:#ececec;cursor:pointer;font-weight:600;';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = 'Save';
      okBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #81b64c;background:#629924;color:#fff;cursor:pointer;font-weight:700;';

      const done = (val) => { overlay.remove(); resolve(val); };
      cancelBtn.onclick = () => done(null);
      okBtn.onclick = () => done(input.value);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') done(input.value);
        if (e.key === 'Escape') done(null);
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(h);
      box.appendChild(p);
      box.appendChild(input);
      box.appendChild(actions);
      overlay.appendChild(box);
      document.body?.appendChild(overlay);
      input.focus();
    });
  }

  function getButtonTray(position) {
    const pos =
      position === 'bottom-right' || position === 'top-left' || position === 'top-right'
        ? position
        : 'bottom-left';
    const id = 'lc-easy-btn-tray-' + pos;
    let tray = document.getElementById(id);
    if (!tray) {
      tray = document.createElement('div');
      tray.id = id;
      const anchor =
        pos === 'bottom-right' ? 'right:18px;bottom:70px;align-items:flex-end;' :
        pos === 'top-left' ? 'left:18px;top:64px;align-items:flex-start;' :
        pos === 'top-right' ? 'right:18px;top:64px;align-items:flex-end;' :
        'left:18px;bottom:18px;align-items:flex-start;';
      tray.style.cssText =
        'position:fixed;' + anchor +
        'z-index:2147483646;display:flex;flex-direction:column;gap:8px;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;';
      document.body?.appendChild(tray);
    }
    return tray;
  }

  function showConfirmModal(title, message, opts) {
    const o = opts || {};
    return new Promise((resolve) => {
      if (!document.body) { resolve(false); return; }
      const overlay = document.createElement('div');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
      const box = document.createElement('div');
      box.style.cssText =
        'width:min(420px,92vw);background:#262421;border:1px solid #3a3733;border-radius:10px;padding:18px;color:#ececec;box-shadow:0 16px 40px rgba(0,0,0,0.6);';
      const h = document.createElement('h3');
      h.style.cssText = 'margin:0 0 8px 0;font-size:16px;';
      h.textContent = String(title || 'Confirm');
      const p = document.createElement('p');
      p.style.cssText = 'margin:0 0 16px 0;font-size:13px;color:#bababa;line-height:1.45;';
      p.textContent = String(message || '');
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = String(o.cancelLabel || 'Cancel');
      cancelBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #3a3733;background:#302e2b;color:#ececec;cursor:pointer;font-weight:600;';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = String(o.confirmLabel || 'Confirm');
      okBtn.style.cssText = o.danger
        ? 'padding:7px 14px;border-radius:6px;border:1px solid #cc3333;background:#b82e2e;color:#fff;cursor:pointer;font-weight:700;'
        : 'padding:7px 14px;border-radius:6px;border:1px solid #81b64c;background:#629924;color:#fff;cursor:pointer;font-weight:700;';

      const onKey = (e) => {
        if (e.key === 'Escape') done(false);
        if (e.key === 'Enter') done(true);
      };
      const done = (val) => {
        window.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(val);
      };
      window.addEventListener('keydown', onKey);
      cancelBtn.onclick = () => done(false);
      okBtn.onclick = () => done(true);
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(h);
      box.appendChild(p);
      box.appendChild(actions);
      overlay.appendChild(box);
      document.body?.appendChild(overlay);
      okBtn.focus();
    });
  }

  function showCustomModal(opts) {
    const o = opts || {};
    const fields = Array.isArray(o.fields) ? o.fields : [];
    return new Promise((resolve) => {
      if (!document.body) { resolve(fields.length > 0 ? null : false); return; }
      const overlay = document.createElement('div');
      overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;';
      const box = document.createElement('div');
      box.style.cssText =
        'width:min(480px,94vw);max-height:86vh;overflow-y:auto;background:#262421;border:1px solid #3a3733;border-radius:10px;padding:18px;color:#ececec;box-shadow:0 16px 40px rgba(0,0,0,0.6);';
      const h = document.createElement('h3');
      h.style.cssText = 'margin:0 0 8px 0;font-size:16px;';
      h.textContent = String(o.title || 'Dialog');
      box.appendChild(h);

      if (o.message) {
        const p = document.createElement('p');
        p.style.cssText = 'margin:0 0 12px 0;font-size:13px;color:#bababa;line-height:1.45;';
        p.textContent = String(o.message);
        box.appendChild(p);
      }

      if (o.body) {
        const bodyWrap = document.createElement('div');
        bodyWrap.style.cssText = 'margin-bottom:14px;';
        if (typeof Node !== 'undefined' && o.body instanceof Node) {
          bodyWrap.appendChild(o.body);
        } else {
          bodyWrap.textContent = String(o.body);
        }
        box.appendChild(bodyWrap);
      }

      const getters = Object.create(null);
      if (fields.length > 0) {
        const form = document.createElement('div');
        form.style.cssText = 'display:flex;flex-direction:column;gap:11px;margin-bottom:16px;';
        fields.forEach((f) => {
          if (!f || !f.key) return;
          const fieldKey = String(f.key);
          if (fieldKey === '__proto__' || fieldKey === 'constructor' || fieldKey === 'prototype') return;
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
          const lbl = document.createElement('label');
          lbl.style.cssText = 'font-size:12.5px;font-weight:600;color:#dedede;';
          lbl.textContent = String(f.label || f.key);
          const fType = f.type || 'text';
          const defVal = f.value !== undefined ? f.value : f.default;

          if (fType === 'boolean' || fType === 'checkbox') {
            const wrap = document.createElement('label');
            wrap.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:#ececec;';
            const inp = document.createElement('input');
            inp.type = 'checkbox';
            inp.checked = Boolean(defVal);
            wrap.appendChild(inp);
            const txt = document.createElement('span');
            txt.textContent = String(f.label || f.key);
            wrap.appendChild(txt);
            row.appendChild(wrap);
            getters[f.key] = () => inp.checked;
          } else if (fType === 'select' && Array.isArray(f.options)) {
            row.appendChild(lbl);
            const sel = document.createElement('select');
            sel.style.cssText =
              'width:100%;padding:8px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:13px;';
            f.options.forEach((opt) => {
              const option = document.createElement('option');
              if (opt && typeof opt === 'object') {
                option.value = String(opt.value);
                option.textContent = String(opt.label || opt.value);
              } else {
                option.value = String(opt);
                option.textContent = String(opt);
              }
              if (String(defVal) === option.value) option.selected = true;
              sel.appendChild(option);
            });
            row.appendChild(sel);
            getters[f.key] = () => sel.value;
          } else if (fType === 'textarea') {
            row.appendChild(lbl);
            const ta = document.createElement('textarea');
            ta.value = defVal != null ? String(defVal) : '';
            ta.placeholder = f.placeholder ? String(f.placeholder) : '';
            ta.style.cssText =
              'width:100%;min-height:76px;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:13px;resize:vertical;';
            row.appendChild(ta);
            getters[f.key] = () => ta.value;
          } else {
            row.appendChild(lbl);
            const inp = document.createElement('input');
            inp.type = fType === 'number' ? 'number' : fType === 'color' ? 'color' : 'text';
            inp.value = defVal != null ? String(defVal) : (fType === 'color' ? '#81b64c' : '');
            if (f.placeholder) inp.placeholder = String(f.placeholder);
            if (fType === 'number') {
              if (typeof f.min === 'number') inp.min = String(f.min);
              if (typeof f.max === 'number') inp.max = String(f.max);
              if (typeof f.step === 'number') inp.step = String(f.step);
            }
            inp.style.cssText =
              fType === 'color'
                ? 'width:54px;height:32px;padding:2px;border-radius:6px;border:1px solid #3a3733;background:#161512;cursor:pointer;'
                : 'width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;border:1px solid #3a3733;background:#161512;color:#ececec;font-size:13px;';
            row.appendChild(inp);
            getters[f.key] = () => (fType === 'number' ? Number(inp.value) : inp.value);
          }

          if (f.description) {
            const desc = document.createElement('div');
            desc.style.cssText = 'font-size:11.5px;color:#999;';
            desc.textContent = String(f.description);
            row.appendChild(desc);
          }
          form.appendChild(row);
        });
        box.appendChild(form);
      }

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = String(o.cancelLabel || 'Cancel');
      cancelBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #3a3733;background:#302e2b;color:#ececec;cursor:pointer;font-weight:600;';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = String(o.confirmLabel || (fields.length > 0 ? 'Save' : 'OK'));
      okBtn.style.cssText =
        'padding:7px 14px;border-radius:6px;border:1px solid #81b64c;background:#629924;color:#fff;cursor:pointer;font-weight:700;';

      const onKey = (e) => {
        if (e.key === 'Escape') done(fields.length > 0 ? null : false);
      };
      const done = (val) => {
        window.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(val);
      };
      window.addEventListener('keydown', onKey);
      cancelBtn.onclick = () => done(fields.length > 0 ? null : false);
      okBtn.onclick = () => {
        if (fields.length > 0) {
          const result = Object.create(null);
          Object.keys(getters).forEach((k) => {
            if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
              result[k] = getters[k]();
            }
          });
          done(result);
        } else {
          done(true);
        }
      };
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(actions);
      overlay.appendChild(box);
      document.body?.appendChild(overlay);
    });
  }

`;
}
