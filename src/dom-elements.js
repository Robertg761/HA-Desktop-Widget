/**
 * Small builders for the elements the main window makes by hand: a text element and a plain
 * button. Text goes in as textContent, never as markup.
 */

/**
 * @param {string} tagName
 * @param {string} className Empty for none.
 * @param {string} text
 * @returns {HTMLElement}
 */
export function createTextElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

/**
 * @param {string} label
 * @param {string} className
 * @param {(event: MouseEvent) => void} onClick
 * @returns {HTMLButtonElement}
 */
export function createActionButton(label, className, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}
