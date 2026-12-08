import React, { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Command } from 'cmdk';

function CommandMenu({ getCommands, onChoose, onClose }) {
  const [query, setQuery] = useState('');
  const groups = new Map();
  for (const command of getCommands(query)) {
    if (!groups.has(command.group)) groups.set(command.group, []);
    groups.get(command.group).push(command);
  }

  return (
    <>
      <header className="command-menu-heading">
        <h2 id="command-menu-title" className="command-menu-title">Quick launch</h2>
        <button className="command-menu-close" type="button" onClick={onClose} aria-label="Close command menu">Close</button>
      </header>
      <Command label="Search commands" shouldFilter={false} loop>
        <Command.Input
          className="command-menu-input"
          placeholder="Search sites, shortcuts, or actions…"
          value={query}
          onValueChange={setQuery}
        />
        <Command.List className="command-menu-list" label="Launch options">
          <Command.Empty className="command-menu-empty">No matches. Try another search.</Command.Empty>
          {[...groups].map(([group, commands]) => (
            <Command.Group className="command-menu-group" key={group} heading={group}>
              {commands.map(command => (
                <Command.Item
                  className="command-menu-item"
                  key={command.id}
                  value={command.id}
                  onSelect={() => onChoose(command)}
                >
                  <span className="command-menu-label">{command.label}</span>
                  {command.detail && <span className="command-menu-detail">{command.detail}</span>}
                </Command.Item>
              ))}
            </Command.Group>
          ))}
        </Command.List>
      </Command>
      <footer className="command-menu-footer" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
        <span><kbd>Enter</kbd> Select</span>
        <span><kbd>Esc</kbd> Close</span>
      </footer>
    </>
  );
}

/** Keep the palette in the app's native modal and close it before running a command. */
export function createCommandMenu({ dialog, getCommands }) {
  const root = createRoot(dialog);
  let opener = null;
  let session = 0;
  dialog.setAttribute('aria-labelledby', 'command-menu-title');

  function close() {
    if (dialog.open) dialog.close();
  }

  function choose(command) {
    if (!dialog.open) return;
    // A command may move focus or open a modal of its own.
    const trigger = opener;
    opener = null;
    close();
    command.run(trigger);
  }

  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const trigger = opener;
    opener = null;
    if (trigger?.isConnected && !dialog.ownerDocument.querySelector('dialog[open]')) {
      trigger.focus({ preventScroll: true });
    }
  });

  return {
    open(trigger = dialog.ownerDocument.activeElement) {
      if (!dialog.open) {
        opener = trigger;
        session += 1;
        flushSync(() => root.render(
          <CommandMenu key={session} getCommands={getCommands} onChoose={choose} onClose={close} />
        ));
        dialog.showModal();
      }
      dialog.querySelector('.command-menu-input').focus({ preventScroll: true });
    },
    close,
    isOpen: () => dialog.open,
  };
}
