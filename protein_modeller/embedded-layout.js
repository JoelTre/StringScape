// Hide the site navigation whenever the modeller runs inside another page.
if (window.self !== window.top) {
    document.documentElement.classList.add('embedded-modeller');
    if (new URLSearchParams(window.location.search).has('stringscape')) {
        document.documentElement.classList.add('stringscape-embedded-modeller');
    }
}
