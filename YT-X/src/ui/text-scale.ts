// Applies Text Size: one <style> element, rewritten when the option changes.

import { configAddChangeListener, configRead } from '../config/config';
import { replaceStyle } from '../styles/insert-style';
import { textScaleCss } from './text-scale-css';

function apply(): void {
  replaceStyle('ytx-text-scale', textScaleCss(configRead('uiTextScale')));
}

export function initTextScale(): void {
  configAddChangeListener('uiTextScale', apply);
  apply();
}
