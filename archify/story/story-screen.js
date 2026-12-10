// The enlarged view of a point screen. Only a Story with point screens carries it.
globalThis.StoryScreen = (() => {
  let viewer;
  // The story pauses under an enlarged screen, so the step it belongs to is still showing when the reader closes it.
  function open(screen){
    if(!viewer){
      viewer=document.createElement('dialog');viewer.className='screen-viewer';viewer.setAttribute('aria-label','Enlarged screen');
      const close=document.createElement('button');close.className='screen-viewer-close';close.type='button';close.textContent='Close';
      const image=document.createElement('img');image.className='screen-viewer-image';
      viewer.append(close,image);viewer.onclick=()=>viewer.close();
      // Keys inside the open screen belong to it, not to playback.
      viewer.onkeydown=event=>event.stopPropagation();
      document.body.append(viewer);
    }
    Story.pause();
    const image=viewer.querySelector('.screen-viewer-image');image.src=screen.src;image.alt=screen.alt;
    viewer.showModal();
  }
  return {open,close:()=>viewer?.close()};
})();
