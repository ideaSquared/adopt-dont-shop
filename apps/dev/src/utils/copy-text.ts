// `navigator.clipboard` only exists on secure pages (https or localhost). The tool is often opened
// from a phone at `http://<lan-ip>:3003`, where it is missing, so fall back to selecting a hidden
// textarea and running the old `copy` command.
const copyWithSelection = (text: string): boolean => {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  field.setSelectionRange(0, text.length);
  try {
    return document.execCommand('copy');
  } finally {
    document.body.removeChild(field);
  }
};

export const copyText = async (text: string): Promise<void> => {
  if (navigator.clipboard !== undefined) {
    return navigator.clipboard.writeText(text);
  }
  if (!copyWithSelection(text)) {
    throw new Error('Copying is not available in this browser');
  }
};
