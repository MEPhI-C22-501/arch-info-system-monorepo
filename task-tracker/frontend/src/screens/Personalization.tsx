import { useState } from 'react';
import { fonts, savePreference, textSizes, themes } from '../preferences';

const sizes = Object.entries(textSizes);

export function Personalization() {
  const root = document.documentElement;
  const [theme, setTheme] = useState(root.dataset.theme);
  const [font, setFont] = useState(root.dataset.font);

  const [size, setSize] = useState(root.dataset.textSize || 'standard');
  const sizeIndex = sizes.findIndex(([value]) => value === size);

  return <section className="screen-content">
    <div className="section-heading"><h1>Персонализация</h1></div>
    <div className="preference-groups">
      <fieldset className="preference-group">
        <legend>Тема оформления</legend>
        <div className="appearance-options theme-options">{Object.entries(themes).map(([value, label]) =>
          <label className="appearance-option" key={value}>
            <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => {
              root.dataset.theme = value;
              setTheme(value);
              savePreference('appearance', value);
            }} />
            <span className="theme-preview" data-theme={value} aria-hidden="true">
              <span className="preview-rail"><i /><i /><i /></span>
              <span className="preview-list"><i /><i /><i /></span>
            </span>
            <span className="option-caption">{label}<span className="choice-indicator" aria-hidden="true" /></span>
          </label>)}</div>
      </fieldset>
      <fieldset className="preference-group">
        <legend>Шрифт интерфейса</legend>
        <div className="appearance-options">{Object.entries(fonts).map(([value, label]) =>
          <label className="appearance-option" key={value}>
            <input type="radio" name="font" value={value} checked={font === value} onChange={() => {
              root.dataset.font = value;
              setFont(value);
              savePreference('font', value);
            }} />
            <span className="font-preview" data-font={value} aria-hidden="true">Аа Бб</span>
            <span className="option-caption">{label}<span className="choice-indicator" aria-hidden="true" /></span>
          </label>)}</div>
      </fieldset>
      <fieldset className="preference-group">
        <legend>Размер текста</legend>
        <div className="text-scale">
          <div className="scale-preview">
            <strong>Название задачи</strong>
            <span>Описание и комментарии</span>
          </div>
          <div className="size-options" data-size={size}>
            <input className="scale-slider" type="range" min={0} max={sizes.length - 1} step={1}
              aria-label="Размер текста" aria-valuetext={sizes[sizeIndex][1]} value={sizeIndex} onChange={event => {
                const [value] = sizes[event.currentTarget.valueAsNumber];
                root.dataset.textSize = value;
                setSize(value);
                savePreference('text-size', value);
              }} />
            {sizes.map(([value, label]) => <span key={value} className="scale-step" data-active={value === size} aria-hidden="true">
              <span className="scale-stop" aria-hidden="true" />
              <span className="scale-value">{label}</span>
            </span>)}
          </div>
        </div>
      </fieldset>
    </div>
  </section>;
}
