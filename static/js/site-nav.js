(() => {
  const header = document.getElementById("siteHeader");
  const inner = document.getElementById("headerInner");
  const menuButton = document.getElementById("siteMenuButton");
  const menu = document.getElementById("site-menu");

  const supportsPopover = Object.hasOwn(HTMLElement.prototype, "popover");

  function isMenuOpen() {
    if (!menu) return false;
    if (supportsPopover) {
      try {
        return menu.matches(":popover-open");
      } catch {
        return menu.classList.contains("is-fallback-open");
      }
    }
    return menu.classList.contains("is-fallback-open");
  }

  function openMenu() {
    if (!menu) return;
    if (supportsPopover && menu.hasAttribute("popover")) {
      try {
        menu.showPopover();
        return;
      } catch {
        // Ignore if already open or invalid state
      }
    }
    menu.classList.add("is-fallback-open");
  }

  function closeMenu() {
    if (!menu) return;
    if (supportsPopover && menu.hasAttribute("popover")) {
      try {
        if (menu.matches(":popover-open")) menu.hidePopover();
      } catch {
        // Ignore
      }
    }
    menu.classList.remove("is-fallback-open");
  }

  if (menuButton && menu && !supportsPopover) {
    menuButton.addEventListener("click", () => {
      if (isMenuOpen()) closeMenu();
      else openMenu();
    });
    document.addEventListener("click", (event) => {
      if (!menu.contains(event.target) && !menuButton.contains(event.target)) {
        closeMenu();
      }
    });
  }

  // Responsive ResizeObserver layout measurement (inline wide vs collapsed popover)
  if (header && inner && menu) {
    let lastWidth = 0;

    const updateNavLayout = () => {
      const currentWidth = header.clientWidth;
      const isWideNow = header.classList.contains("is-wide");
      if (!isWideNow && currentWidth <= lastWidth && lastWidth !== 0) {
        lastWidth = currentWidth;
        return;
      }
      lastWidth = currentWidth;

      const wasOpen = isMenuOpen();
      header.classList.add("is-measuring");
      if (wasOpen) closeMenu();

      menu.removeAttribute("popover");
      header.classList.add("is-wide");

      const fitsInline = inner.scrollWidth <= inner.clientWidth;

      if (fitsInline) {
        header.classList.add("is-wide");
        menu.removeAttribute("popover");
        menu.classList.remove("is-fallback-open");
      } else {
        header.classList.remove("is-wide");
        if (supportsPopover) {
          menu.setAttribute("popover", "auto");
        }
        if (wasOpen) openMenu();
      }

      requestAnimationFrame(() => {
        header.classList.remove("is-measuring");
      });
    };

    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(updateNavLayout);
      observer.observe(header);
      observer.observe(menu);
    } else {
      window.addEventListener("resize", updateNavLayout);
    }
    updateNavLayout();

    menu.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", () => closeMenu());
    });
  }
})();
