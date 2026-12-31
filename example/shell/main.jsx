import { createRoot } from 'react-dom/client';

export async function start(loadRemoteModule) {
  // The hook in Widget throws when the page has two copies of React.
  const { Widget } = await loadRemoteModule('remote', './widget');
  createRoot(document.querySelector('#app')).render(<Widget />);
}
