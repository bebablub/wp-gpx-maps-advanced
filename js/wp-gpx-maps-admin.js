(function () {
  "use strict";

  const strings = Object.assign(
    {
      copy: "Copy",
      copied: "Copied",
      noFile: "No file selected",
      noResults: "Nothing found.",
    },
    window.WPGPXMAPS_ADMIN || {},
  );

  function ready(fn) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", fn);
    } else {
      fn();
    }
  }

  function fallbackCopy(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        // fall through to the legacy path
      }
    }
    return fallbackCopy(text);
  }

  function initCopy() {
    document.addEventListener("click", async (event) => {
      const button = event.target.closest(".wpgpxmaps-copy-btn");
      if (!button) {
        return;
      }
      event.preventDefault();
      const ok = await copyText(button.getAttribute("data-copy") || "");
      if (!ok) {
        return;
      }
      button.textContent = strings.copied;
      button.classList.add("is-copied");
      window.setTimeout(() => {
        button.textContent = strings.copy;
        button.classList.remove("is-copied");
      }, 1500);
    });
  }

  function initConfirm() {
    document.addEventListener("submit", (event) => {
      const form = event.target.closest("form[data-wpgpxmaps-confirm]");
      if (
        form &&
        !window.confirm(form.getAttribute("data-wpgpxmaps-confirm"))
      ) {
        event.preventDefault();
      }
    });
  }

  function initFilters() {
    document.querySelectorAll("[data-wpgpxmaps-filter]").forEach((input) => {
      const table = document.getElementById(
        input.getAttribute("data-wpgpxmaps-filter"),
      );
      if (!table) {
        return;
      }
      const card = table.closest(".wpgpxmaps-card");
      const empty = card ? card.querySelector(".wpgpxmaps-empty") : null;
      input.addEventListener("input", () => {
        const needle = input.value.trim().toLowerCase();
        let visible = 0;
        table.querySelectorAll("tbody tr").forEach((row) => {
          const show =
            needle === "" || row.textContent.toLowerCase().includes(needle);
          row.hidden = !show;
          if (show) {
            visible++;
          }
        });
        if (empty) {
          empty.hidden = visible > 0;
        }
      });
    });
  }

  function initDropZone() {
    document.querySelectorAll(".wpgpxmaps-drop").forEach((form) => {
      const zone = form.querySelector(".wpgpxmaps-drop-zone");
      const input = form.querySelector('input[type="file"]');
      const label = form.querySelector(".wpgpxmaps-drop-file");
      if (!zone || !input || !label) {
        return;
      }
      const update = () => {
        const file = input.files && input.files[0];
        label.textContent = file
          ? file.name
          : label.getAttribute("data-empty") || strings.noFile;
        zone.classList.toggle("has-file", !!file);
      };
      input.addEventListener("change", update);
      ["dragenter", "dragover"].forEach((name) => {
        zone.addEventListener(name, (event) => {
          event.preventDefault();
          zone.classList.add("is-over");
        });
      });
      ["dragleave", "dragend"].forEach((name) => {
        zone.addEventListener(name, () => zone.classList.remove("is-over"));
      });
      zone.addEventListener("drop", (event) => {
        event.preventDefault();
        zone.classList.remove("is-over");
        const files = event.dataTransfer && event.dataTransfer.files;
        if (files && files.length) {
          try {
            input.files = files;
          } catch (e) {
            return;
          }
          update();
        }
      });
    });
  }

  function initColorReadout() {
    document.querySelectorAll('input[type="color"]').forEach((input) => {
      const hex =
        input.parentElement &&
        input.parentElement.querySelector(".wpgpxmaps-hex");
      if (hex) {
        input.addEventListener("input", () => {
          hex.textContent = input.value;
        });
      }
    });
  }

  ready(() => {
    initCopy();
    initConfirm();
    initFilters();
    initDropZone();
    initColorReadout();
  });
})();
