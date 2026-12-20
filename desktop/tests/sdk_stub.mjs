// Desktop plugin test stub: SDK components become plain DOM elements; Select is a native <select> (the real SDK uses Radix).
import path from 'node:path'
import { NM } from './paths.mjs'
const React = (await import(path.join(NM, 'react/index.js'))).default

function stub(name, render) {
  return function Stub(props) {
    const handlers = {};
    if (typeof props.onClick === 'function') handlers.onClick = props.onClick;
    if (typeof props.disabled === 'boolean') handlers['aria-disabled'] = props.disabled ? 'true' : 'false';
    if (typeof props.id === 'string') handlers.id = props.id;
    if (props.loading) handlers['aria-busy'] = 'true';
    if (typeof props.title === 'string') handlers.title = props.title;
    if (typeof props['aria-label'] === 'string') handlers['aria-label'] = props['aria-label'];
    if (props.style && typeof props.style === 'object') handlers.style = props.style;
    if (props.variant !== undefined) handlers['data-variant'] = String(props.variant);
    if (props['aria-pressed'] !== undefined) handlers['aria-pressed'] = String(props['aria-pressed']);
    if (props.size !== undefined) handlers['data-size'] = String(props.size);
    return React.createElement('div', Object.assign({ 'data-stub': name }, handlers), render ? render(props) : null);
  };
}

export const Badge = stub('Badge', p => String(p.children ?? ''));
export const Button = stub('Button', p => String(p.children ?? ''));
// CopyButton stub: records the copied text and fires onCopied like the real one after a successful copy
export const CopyButton = ({ text, label, onCopied, stopPropagation }) =>
  React.createElement('button', { 'data-stub': 'CopyButton', 'aria-label': label, 'data-copy': String(text), onClick: e => {
    if (stopPropagation) e.stopPropagation();
    (globalThis.__copied = globalThis.__copied || []).push(String(text));
    if (onCopied) onCopied();
  } });
export const EmptyState = stub('EmptyState', p => String(p.title ?? ''));
export const ErrorState = stub('ErrorState', p => String(p.title ?? ''));

export function ConfirmDialog(props) {
  if (!props.open) return null;
  return React.createElement('div', { 'data-stub': 'ConfirmDialog', role: 'dialog', 'aria-modal': 'true' },
    React.createElement('h2', null, String(props.title ?? '')),
    props.description ? React.createElement('p', null, String(props.description)) : null,
    React.createElement('div', { 'data-stub': 'Button', onClick: () => props.onClose && props.onClose() }, String(props.cancelLabel ?? 'Mégse')),
    React.createElement('div', { 'data-stub': 'Button', onClick: () => props.onConfirm && props.onConfirm() }, String(props.confirmLabel ?? 'Megerősítés')));
}

export const inputHandlers = {};
export const Input = props => {
  const { children, ...rest } = props;
  if (rest.id && typeof rest.onChange === 'function') inputHandlers[rest.id] = rest.onChange;
  return React.createElement('input', Object.assign({ 'data-stub': 'Input' }, rest));
};
export const SegmentedControl = ({ options, value, onChange }) =>
  React.createElement('div', { 'data-stub': 'SegmentedControl', role: 'radiogroup' },
    (options || []).map(o => React.createElement('button', { key: o.id, role: 'radio', 'data-seg-id': o.id, 'aria-checked': o.id === value ? 'true' : 'false', onClick: () => onChange && onChange(o.id) }, String(o.label))));
export const Textarea = props => {
  const { children, ...rest } = props;
  return React.createElement('textarea', Object.assign({ 'data-stub': 'Textarea' }, rest));
};
export const Checkbox = ({ checked, onCheckedChange, id, 'aria-label': ariaLabel }) =>
  React.createElement('button', { 'data-stub': 'Checkbox', id, 'aria-label': ariaLabel, role: 'checkbox', 'aria-checked': checked ? 'true' : 'false', onClick: () => onCheckedChange && onCheckedChange(!checked) });


export const Select = ({ children, value, onValueChange, id }) =>
  React.createElement('select', {
    'data-stub': 'Select',
    id: id,
    value: value || '',
    onChange: event => onValueChange && onValueChange(event.target.value),
  }, (() => {
    const items = [];
    const collect = node => {
      React.Children.toArray(node).forEach(child => {
        if (!child || !child.props) return;
        if (child.type === SelectItem) {
          items.push(child);
          return;
        }
        collect(child.props.children);
      });
    };
    collect(children);
    return items.map(option => React.createElement('option', {
      key: option.key || option.props.value,
      value: option.props.value || '',
    }, option.props.children));
  })());
export const SelectTrigger = ({ children, id }) =>
  React.createElement('span', { 'data-stub': 'SelectTrigger', id }, children);
export const SelectValue = ({ placeholder }) =>
  React.createElement('span', { 'data-stub': 'SelectValue' }, placeholder || '');
export const SelectContent = ({ children }) =>
  React.createElement('span', { 'data-stub': 'SelectContent' }, children);
export const SelectItem = ({ children, value }) =>
  React.createElement('option', { value: value || '' }, children);
// Locale bundles for the plugin i18n SDK: a plugin registers one bundle map
// per locale; components resolve dot-path keys against the active app locale
// (globalThis.__locale in tests, default 'en') with an English fallback.
const pluginBundles = new Map()

export function registerPluginMessages(id, bundles) {
  pluginBundles.set(id, bundles)
}

function lookup(bundle, key, args) {
  let node = bundle
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined
    node = node[part]
  }
  if (node === undefined) return undefined
  return typeof node === 'function' ? node(...args) : node
}

export function usePluginI18n(id) {
  return (key, ...args) => {
    const locale = globalThis.__locale || 'en'
    const bundles = pluginBundles.get(id)
    const pick = l => (bundles ? lookup(bundles[l], key, args) : undefined)
    return pick(locale) ?? pick('en') ?? key
  }
}

export const Spinner = stub('Spinner', () => '')
export const PALETTE_AREA = 'palette', ROUTES_AREA = 'routes', SIDEBAR_NAV_AREA = 'sidebar'
export const host = {
  navigate: path => {
    globalThis.__navigated = globalThis.__navigated || [];
    globalThis.__navigated.push(path);
  },
  notify: input => {
    globalThis.__navszNotices = globalThis.__navszNotices || [];
    globalThis.__navszNotices.push(input);
  },
  notifyError: input => {
    globalThis.__navszNotices = globalThis.__navszNotices || [];
    globalThis.__navszNotices.push(input);
  }
};
export const icons = new Proxy({}, { get: (_t, name) => { const Icon = () => null; Icon.displayName = name; return Icon; } });
export default { Badge, Button, ConfirmDialog, CopyButton, EmptyState, ErrorState, Input, SegmentedControl, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, host, icons };
