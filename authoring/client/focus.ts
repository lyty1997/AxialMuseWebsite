import type {KeyboardEvent} from 'react';

function available(element:HTMLElement){
  return element.isConnected && !element.matches(':disabled') && !element.closest('[inert],.conceal')
    && element.getClientRects().length>0 && getComputedStyle(element).visibility==='visible';
}

export function focusVisible(element?:Element|null){
  if(!(element instanceof HTMLElement) || element===document.body || !available(element))return false;
  element.focus();
  return document.activeElement===element;
}

// 对话框可位于目录抽屉内。只有最内侧的活动区域处理 Tab 边界。
export function containTabs(event:KeyboardEvent<HTMLElement>){
  if(event.key!=='Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey)return;
  const root=event.currentTarget;
  if((event.target as Element).closest('dialog[open]')!==root.closest('dialog[open]'))return;
  const items=Array.from(root.querySelectorAll<HTMLElement>(
    'button,input,textarea,select,a[href],summary,[tabindex],[contenteditable=true]'
  )).filter(element=>element.tabIndex>=0 && available(element));
  const first=items[0],last=items.at(-1);
  if(!first || !last){event.preventDefault();root.focus();return}
  if(event.target===root || event.target===(event.shiftKey?first:last)){
    event.preventDefault();
    (event.shiftKey?last:first).focus();
  }
}
