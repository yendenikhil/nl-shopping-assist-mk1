// One line of Settings' Members list, with the buttons the signed-in Member may use. It takes the
// document and the page's helpers, so it needs no page around it. Links are shown as text to select:
// the clipboard API does not work over plain HTTP (ADR-0012).
const button = (doc, label, onClick) => {
  const element = doc.createElement('button');
  element.type = 'button';
  element.className = 'primary-button secondary';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
};

/**
 * ctx: { youAreOwner, origin, api(method, path, body), reload(), say(text), confirm(text) }.
 * A Member can remove their own Household's people; an Owner can also make a reset link for any
 * Member and make a Member an Owner or take the right away.
 */
export function memberItem(doc, member, ctx) {
  const li = doc.createElement('li');
  li.append(`${member.name}${member.you ? ' (you)' : ''}${member.owner ? ' · Owner' : ''} `);
  const attempt = async (work, failure) => {
    try {
      await work();
    } catch (error) {
      ctx.say(`${failure}: ${error.message}`);
    }
  };

  if (ctx.youAreOwner) {
    li.append(
      button(doc, 'Make a reset link', () =>
        attempt(async () => {
          const { path } = await ctx.api('POST', `/api/members/${member.id}/reset`);
          const field = doc.createElement('input');
          field.type = 'text';
          field.readOnly = true;
          field.value = `${ctx.origin}${path}`;
          field.setAttribute('size', '40');
          field.setAttribute('aria-label', `Reset link for ${member.name}`);
          field.addEventListener('focus', () => field.select());
          const hint = doc.createElement('p');
          hint.className = 'size';
          hint.textContent = `Send this link to ${member.name}. It works once, for 24 hours. Select it to copy it.`;
          li.append(hint, field);
          field.select();
        }, 'Could not make a reset link'),
      ),
    );
  }
  if (ctx.youAreOwner && !member.you) {
    li.append(
      button(doc, member.owner ? 'Remove Owner right' : 'Make an Owner', () =>
        attempt(async () => {
          await ctx.api('PUT', `/api/members/${member.id}/owner`, { owner: !member.owner });
          await ctx.reload();
          ctx.say(`${member.name} ${member.owner ? 'is no longer an Owner' : 'is an Owner now'}.`);
        }, 'Could not change that'),
      ),
    );
  }
  if (!member.you) {
    li.append(
      button(doc, 'Remove', () =>
        attempt(async () => {
          if (!ctx.confirm(`Remove ${member.name}? They are signed out at once. Their Household's data stays.`)) return;
          await ctx.api('DELETE', `/api/members/${member.id}`);
          await ctx.reload();
          ctx.say(`${member.name} was removed.`);
        }, 'Could not remove'),
      ),
    );
  }
  return li;
}
