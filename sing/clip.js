// The editor uses integer hundredths. Only convert to sample boundaries
// once, on the same mixed buffer for the WAV and both video encoders.
export function clockText(cs) {
  return (
    Math.floor(cs / 6000) +
    ":" +
    String(Math.floor(cs / 100) % 60).padStart(2, "0") +
    "." +
    String(cs % 100).padStart(2, "0")
  );
}
export function parseClock(value) {
  const m = /^(?:(\d+):)?(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!m || (m[1] && Number(m[2]) >= 60)) return NaN;
  return (
    6000 * Number(m[1] || 0) +
    100 * Number(m[2]) +
    Number((m[3] || "").padEnd(2, "0"))
  );
}
export function cutRange(start, end, length, rate) {
  const max = Math.ceil((length * 100) / rate);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > max ||
    end <= start
  )
    return null;
  const from = Math.round((start * rate) / 100);
  const to = Math.min(length, Math.round((end * rate) / 100));
  if (to <= from) return null;
  const stamp = (t) => clockText(t).replace(":", "m").replace(".", "s");
  return {
    from,
    to,
    suffix:
      from === 0 && to === length ? "" : "-" + stamp(start) + "-" + stamp(end),
  };
}

export function clipEditor(length, rate, position, changed) {
  const get = (id) => document.getElementById(id);
  const panel = get("clipPanel"),
    toggle = get("clipToggle");
  const fields = [get("clipIn"), get("clipOut")];
  const sliders = [get("leftGrip"), get("rightGrip")];
  const max = () => Math.ceil((length() * 100) / rate);
  let bounds = [0, max()];
  const range = () =>
    panel.hidden
      ? cutRange(0, max(), length(), rate)
      : cutRange(...bounds, length(), rate);
  function show(editing = false) {
    const valid = range();
    const span = get("clipSpan");
    span.textContent = valid
      ? clockText(bounds[1] - bounds[0]) + " 선택"
      : "시작과 끝 시간을 확인하세요";
    span.classList.toggle("invalid", !valid);
    for (const [i, field] of fields.entries()) {
      field.setAttribute("aria-invalid", String(!valid));
      if (!editing && valid) field.value = clockText(bounds[i]);
      if (valid) {
        sliders[i].max = max();
        sliders[i].value = bounds[i];
        sliders[i].setAttribute("aria-valuetext", clockText(bounds[i]));
        panel.style.setProperty(
          i ? "--out" : "--in",
          (bounds[i] / max()) * 100 + "%",
        );
      }
    }
    changed();
  }
  function setPoint(i, value) {
    if (
      !Number.isFinite(bounds[1 - i]) ||
      bounds[1 - i] < 0 ||
      bounds[1 - i] > max()
    )
      bounds[1 - i] = i ? 0 : max();
    if (i === 0 && value >= bounds[1]) bounds[1] = max();
    if (i === 1 && value <= bounds[0]) bounds[0] = 0;
    bounds[i] = i
      ? Math.max(1, Math.min(max(), value))
      : Math.min(max() - 1, Math.max(0, value));
    show();
  }
  function open(on) {
    panel.hidden = !on;
    toggle.setAttribute("aria-expanded", String(on));
    bounds = [on ? Math.round(position() * 100) : 0, max()];
    if (bounds[0] >= bounds[1]) bounds[0] = 0;
    show();
  }
  toggle.onclick = () => open(panel.hidden);
  get("wholeSong").onclick = () => open(false);
  for (const [i, field] of fields.entries()) {
    field.oninput = () => {
      bounds[i] = parseClock(field.value);
      show(true);
    };
    field.onblur = () => {
      if (range()) field.value = clockText(bounds[i]);
    };
    field.onkeydown = (e) => {
      if (e.key === "Enter") field.blur();
    };
    get(i ? "markOut" : "markIn").onclick = () =>
      setPoint(i, Math.round(position() * 100));
    const s = sliders[i];
    s.oninput = () => {
      if (!range()) bounds = [0, max()];
      bounds[i] = i
        ? Math.max(bounds[0] + 1, +s.value)
        : Math.min(bounds[1] - 1, +s.value);
      show();
    };
  }
  return { range, reset: () => open(false) };
}
