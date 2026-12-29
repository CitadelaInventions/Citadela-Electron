const form = document.querySelector('form'), status = document.querySelector('[role=status]');
const invite = new URLSearchParams(location.hash.slice(1)).get('join');
let waiting;
function show(state) {
  if (state === 'active' || state === 'paused') { location.replace('/workbench/'); return; }
  status.textContent = 'Waiting for the host to admit you…';
  form.hidden = true;
  waiting ??= setInterval(check, 1600);
}
async function check() {
  try {
    const response = await fetch('/api/access');
    if (response.ok) show((await response.json()).state);
    else if (waiting) { clearInterval(waiting); waiting = undefined; form.hidden = !invite; status.textContent = 'Request a new invitation or ask to rejoin.'; }
  } catch { status.textContent = 'Waiting for the host to reconnect…'; }
}
form.hidden = !invite;
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const response = await fetch('/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: invite, name: form.elements.name.value }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    show(result.state);
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
});
void check();
