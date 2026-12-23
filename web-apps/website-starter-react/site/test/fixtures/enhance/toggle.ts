for (const button of document.querySelectorAll<HTMLButtonElement>('[data-enhance="toggle"]')) {
  button.addEventListener('click', () => {
    button.textContent = button.textContent === 'off' ? 'on' : 'off'
  })
}
