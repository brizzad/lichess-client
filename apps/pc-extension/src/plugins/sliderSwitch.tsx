/** Toggle switch markup used across the plugins page (a plain render helper, not a component). */
export const sliderSwitch = (checked: boolean, onChange: (next: boolean) => void, disabled = false, title?: string) => (
  <label className="pl-switch" title={title}>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span className="pl-switch-track">
      <span className="pl-switch-thumb" />
    </span>
  </label>
);
