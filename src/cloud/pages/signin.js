const reasons = {
  cancelled: 'Sign-in was cancelled. Nothing was connected.',
  expired: 'That sign-in link expired. Start again with the button below.',
  needs_youtube: 'TubeDesk needs both YouTube permissions to work. Sign in again and leave both boxes ticked.',
  failed: 'Google could not complete the sign-in. Try again in a moment.',
  closed: 'New sign-ups are paused for maintenance. If you already have an account, sign in with the Google account you used before.',
};
const why = new URLSearchParams(location.search).get('signin');
if (reasons[why]) { const n = document.getElementById('notice'); n.textContent = reasons[why]; n.hidden = false; }
