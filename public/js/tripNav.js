// On a narrow screen the trip menu scrolls sideways: start with the current
// part of the trip in view.
(function () {
    'use strict';
    const nav = document.querySelector('.trip-nav');
    const current = nav && nav.querySelector('[aria-current]');
    if (current) nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
})();
