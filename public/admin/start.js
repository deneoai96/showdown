// The build pins this loader and its entire module graph to one content hash.
// If the graph has not reached this edge yet, do not fall back to older code.
const boot=document.getElementById('backstage-boot');
const retry=document.getElementById('boot-retry');
retry.addEventListener('click',()=>location.reload());
import('./app.js').catch(()=>{
  if(!boot.isConnected)return;
  document.getElementById('boot-status').textContent=
    'Backstage could not finish loading. A new release may still be arriving. Try again shortly.';
  retry.hidden=false;
});
