"use strict";

function debounce(func, wait) {
  var timeout;

  return function () {
    var context = this;
    var args = arguments;
    clearTimeout(timeout);

    timeout = setTimeout(function () {
      timeout = null;
      func.apply(context, args);
    }, wait);
  };
}

function makeTeaser(body, terms) {
  const TERM_WEIGHT = 40;
  const NORMAL_WORD_WEIGHT = 2;
  const FIRST_WORD_WEIGHT = 8;
  const TEASER_MAX_WORDS = 10;

  const stemmedTerms = terms.map(function (w) {
    return elasticlunr.stemmer(w.toLowerCase());
  });
  let termFound = false;
  let index = 0;
  const weighted = [];

  const sentences = body.toLowerCase().split(". ");

  for (let i = 0; i < sentences.length; i++) {
    const words = sentences[i].split(" ");
    let value = FIRST_WORD_WEIGHT;

    for (let j = 0; j < words.length; j++) {
      const word = words[j];

      if (word.length > 0) {
        for (let k = 0; k < stemmedTerms.length; k++) {
          if (elasticlunr.stemmer(word).startsWith(stemmedTerms[k])) {
            value = TERM_WEIGHT;
            termFound = true;
          }
        }
        weighted.push([word, value, index]);
        value = NORMAL_WORD_WEIGHT;
      }

      index += word.length;
      index += 1;
    }

    index += 1;
  }

  if (weighted.length === 0) {
    return body;
  }

  const windowWeights = [];
  const windowSize = Math.min(weighted.length, TEASER_MAX_WORDS);

  let curSum = 0;
  for (let i = 0; i < windowSize; i++) {
    curSum += weighted[i][1];
  }
  windowWeights.push(curSum);

  for (let i = 0; i < weighted.length - windowSize; i++) {
    curSum -= weighted[i][1];
    curSum += weighted[i + windowSize][1];
    windowWeights.push(curSum);
  }

  let maxSumIndex = 0;
  if (termFound) {
    let maxFound = 0;
    for (let i = windowWeights.length - 1; i >= 0; i--) {
      if (windowWeights[i] > maxFound) {
        maxFound = windowWeights[i];
        maxSumIndex = i;
      }
    }
  }

  const teaser = [];
  let startIndex = weighted[maxSumIndex][2];
  for (let i = maxSumIndex; i < maxSumIndex + windowSize; i++) {
    const word = weighted[i];
    if (startIndex < word[2]) {
      teaser.push(body.substring(startIndex, word[2]));
      startIndex = word[2];
    }

    if (word[1] === TERM_WEIGHT) {
      teaser.push("<b>");
    }
    startIndex = word[2] + word[0].length;
    teaser.push(body.substring(word[2], startIndex));

    if (word[1] === TERM_WEIGHT) {
      teaser.push("</b>");
    }
  }
  teaser.push("…");
  return teaser.join("");
}

function formatSearchResultItem(item, terms) {
  return (
    `<article class='box'>` +
    `<h1 class='title'>` +
    `<a class='link' href='${item.ref}'>${item.doc.title}</a>` +
    `</h1>` +
    `<div class='content mt-2'>` +
    `${makeTeaser(item.doc.body, terms)}` +
    `<a href='${item.ref}'>` +
    `Read More <span class="icon is-small"><i class="fas fa-arrow-right fa-xs"></i></span>` +
    `</a>` +
    `</div>` +
    `</article>`
  );
}

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error("Could not load " + url));
    };
    document.head.appendChild(script);
  });
}

function initSearch() {
  const input = document.getElementById("search");
  const items = document.querySelector(".search-results__items");
  if (!input || !items) return;

  let indexPromise;
  function getIndex() {
    // Share a pending load across keystrokes, but allow a retry after failure.
    if (!indexPromise) {
      indexPromise = Promise.all([
        window.elasticlunr || loadScript(input.dataset.library),
        window.searchIndex || loadScript(input.dataset.index),
      ]).then(() => window.elasticlunr.Index.load(window.searchIndex))
        .catch(error => {
          indexPromise = null;
          throw error;
        });
    }
    return indexPromise;
  }

  let currentTerm = "";
  let requestId = 0;

  const search = debounce(async (term, id) => {
    if (!term) return;
    try {
      const index = await getIndex();
      if (id !== requestId) return;

      const results = index.search(term, {
        bool: "AND",
        fields: { title: { boost: 2 }, body: { boost: 1 } },
      });
      if (!results.length) items.textContent = "No results found.";
      for (const result of results.slice(0, 10)) {
        const item = document.createElement("div");
        item.classList.add("mb-4");
        item.innerHTML = formatSearchResultItem(result, term.split(/\s+/));
        items.appendChild(item);
      }
    } catch (error) {
      if (id !== requestId) return;
      currentTerm = null;
      items.textContent = "Search is unavailable. Try typing again.";
      console.error(error);
    }
  }, 150);

  function updateSearch() {
    const term = input.value.trim();
    if (term === currentTerm) return;
    currentTerm = term;
    items.replaceChildren();
    // Invalidate pending results immediately, even if a term is typed again.
    search(term, ++requestId);
  }

  input.addEventListener("input", updateSearch);
  updateSearch();
}

function initTheme() {
  const toggle = document.getElementById("dark-mode");
  if (!toggle) return;

  function applyTheme(dark) {
    toggle.setAttribute("aria-pressed", String(dark));
    toggle.title = dark ? "Switch to light theme" : "Switch to dark theme";
    if (dark) document.body.setAttribute("theme", "dark");
    else document.body.removeAttribute("theme");
  }

  try {
    applyTheme(localStorage.getItem("theme") === "dark");
  } catch {
    // Storage can be disabled. The toggle still works on this page.
  }
  toggle.addEventListener("click", () => {
    const dark = toggle.getAttribute("aria-pressed") !== "true";
    applyTheme(dark);
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      // A preference can only persist when storage is enabled.
    }
  });
}

function documentReadyCallback() {
  initTheme();

  const navbarBurger = document.querySelector(".navbar-burger");
  const navbarMenu = document.querySelector(".navbar-menu");
  if (navbarBurger && navbarMenu) {
    navbarBurger.addEventListener("click", () => {
      const expanded = navbarMenu.classList.toggle("is-active");
      navbarBurger.classList.toggle("is-active", expanded);
      navbarBurger.setAttribute("aria-expanded", String(expanded));
    });
  }

  document.querySelectorAll("div.navbar-end > a.navbar-item").forEach((el) => {
    const href = el.getAttribute("href");
    const currentPath = location.pathname;
    let isActive = false;
    
    // Exact match for home page
    if (href === "/" && currentPath === "/") {
      isActive = true;
    }
    // For other pages, check if current path starts with href (but not for home)
    else if (href !== "/" && currentPath.startsWith(href)) {
      isActive = true;
    }
    
    if (isActive && !el.classList.contains("is-active")) {
      document.querySelectorAll("a.navbar-item.is-active").forEach(itm => itm.classList.remove("is-active"));
      el.classList.add("is-active");
    }
  })

  const navSearch = document.getElementById("nav-search");
  const searchModal = document.getElementById("search-modal");
  const searchInput = document.getElementById("search");
  if (navSearch && searchModal?.showModal && searchInput) {
    navSearch.setAttribute("aria-haspopup", "dialog");
    navSearch.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      searchModal.showModal();
      document.documentElement.classList.add("is-clipped");
      searchInput.focus();
      searchInput.select();
    });
    searchModal.querySelectorAll(".modal-close, .modal-background").forEach(el => {
      el.addEventListener("click", () => searchModal.close());
    });
    // Escape should dismiss the dialog even when the search field contains text.
    searchModal.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        searchModal.close();
      }
    });
    searchModal.addEventListener("close", () => {
      document.documentElement.classList.remove("is-clipped");
      navSearch.focus();
    });
  }

  initSearch();

  if (typeof mermaid !== "undefined") {
    mermaid.initialize({ startOnLoad: true });
  }

  if (typeof chartXkcd !== "undefined") {
    document.querySelectorAll(".chart").forEach((el, i) => {
      el.setAttribute("id", `chart-${i}`);

      let svg = document.getElementById(`chart-${i}`);
      let { type, ...chartData } = JSON.parse(el.textContent);
      new chartXkcd[type](svg, chartData);
    });
  }
  const sanitizeUrl = window.sanitizeUrl || (window.sanitizeUrl = (candidate, fallback) => {
    try {
      const url = new URL(candidate, window.location.origin);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return url.href;
      }
    } catch (err) {
      // ignore invalid URL
    }
    return fallback;
  });

  if (typeof Galleria !== "undefined") {
    document.querySelectorAll(".galleria").forEach((el, i) => {
      el.setAttribute("id", `galleria-${i}`);

      let { images } = JSON.parse(el.textContent);

      for (let image of images) {
        const a = document.createElement('a');
        const safeHref = sanitizeUrl(image.src, "#");
        const safeImgSrc = sanitizeUrl(image.src, "");
        a.href = safeHref;
        const img = document.createElement('img');
        img.src = safeImgSrc;
        img.setAttribute('data-title', image.title);
        img.setAttribute('data-description', image.description);
        a.appendChild(img);
        el.appendChild(a);
      }

      Galleria.run(".galleria");
    });
  }

  if (typeof mapboxgl !== "undefined") {
    document.querySelectorAll(".map").forEach((el, i) => {
      el.setAttribute("id", `map-${i}`);

      mapboxgl.accessToken = document.querySelector("meta[name=mapbox-access-token]").content;
      let zoom = el.querySelector(".mapbox-zoom").textContent.trim();

      let map = new mapboxgl.Map({
        container: `map-${i}`,
        style: "mapbox://styles/mapbox/light-v10",
        center: [-96, 37.8],
        zoom: zoom,
      });

      map.addControl(new mapboxgl.NavigationControl());

      let geojson = JSON.parse(el.querySelector(".mapbox-geojson").textContent.trim());

      const center = [0, 0];

      geojson.features.forEach(function (marker) {
        center[0] += marker.geometry.coordinates[0];
        center[1] += marker.geometry.coordinates[1];

        const popupContent = document.createElement('div');
        const title = document.createElement('h3');
        title.textContent = marker.properties.title;
        const description = document.createElement('p');
        description.textContent = marker.properties.description;
        popupContent.appendChild(title);
        popupContent.appendChild(description);

        new mapboxgl.Marker()
          .setLngLat(marker.geometry.coordinates)
          .setPopup(
            new mapboxgl.Popup({ offset: 25 })
              .setDOMContent(popupContent)
          )
          .addTo(map);
      });

      center[0] = center[0] / geojson.features.length;
      center[1] = center[1] / geojson.features.length;

      map.setCenter(center);
    });
  }

  if (typeof renderMathInElement !== "undefined") {
    renderMathInElement(document.body, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
        { left: '\\[', right: '\\]', display: true }
      ]
    });
  }
};

if (document.readyState === 'loading') {  // Loading hasn't finished yet
  document.addEventListener('DOMContentLoaded', documentReadyCallback);
} else {  // `DOMContentLoaded` has already fired
  documentReadyCallback();
}
