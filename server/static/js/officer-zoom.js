/* Officer page interactions, with no framework and no build step:
 *
 *  1. The result-sheet thumbnail opens a full-screen viewer. It zooms with
 *     visible buttons, pans by scrolling, and closes with Escape, the Close
 *     button, or a tap outside the photo. Nothing is hover-only.
 *  2. A correction or a flag needs a reason before the browser sends it. This
 *     is a convenience only: review_result enforces the same rule, so the form
 *     still works with JavaScript off.
 */
(function () {
  "use strict";

  var MIN_REASON = 3;

  function initZoom() {
    var overlay = document.querySelector("[data-zoom-overlay]");
    if (!overlay) return;

    var image = overlay.querySelector("[data-zoom-image]");
    var stage = overlay.querySelector("[data-zoom-stage]");
    var level = overlay.querySelector("[data-zoom-level]");
    var closeButton = overlay.querySelector("[data-zoom-close]");
    var zoom = 1;
    var lastFocus = null;

    function applyZoom() {
      image.style.width = (zoom * 100) + "%";
      level.textContent = Math.round(zoom * 100) + "%";
    }

    function open(src, alt) {
      lastFocus = document.activeElement;
      image.src = src;
      image.alt = alt || "Result sheet photo";
      zoom = 1;
      applyZoom();
      overlay.hidden = false;
      document.body.classList.add("zoom-open");
      if (closeButton) closeButton.focus();
    }

    function close() {
      overlay.hidden = true;
      image.removeAttribute("src");
      image.alt = "";
      document.body.classList.remove("zoom-open");
      if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
    }

    function step(amount) {
      zoom = Math.min(5, Math.max(1, Math.round((zoom + amount) * 10) / 10));
      applyZoom();
    }

    Array.prototype.forEach.call(
      document.querySelectorAll("[data-zoom-src]"),
      function (button) {
        button.addEventListener("click", function () {
          open(
            button.getAttribute("data-zoom-src"),
            button.getAttribute("data-zoom-alt")
          );
        });
      }
    );

    Array.prototype.forEach.call(
      overlay.querySelectorAll("[data-zoom-in]"),
      function (button) {
        button.addEventListener("click", function () { step(0.5); });
      }
    );

    Array.prototype.forEach.call(
      overlay.querySelectorAll("[data-zoom-out]"),
      function (button) {
        button.addEventListener("click", function () { step(-0.5); });
      }
    );

    Array.prototype.forEach.call(
      overlay.querySelectorAll("[data-zoom-reset]"),
      function (button) {
        button.addEventListener("click", function () {
          zoom = 1;
          applyZoom();
          if (stage) stage.scrollTo(0, 0);
        });
      }
    );

    if (closeButton) closeButton.addEventListener("click", close);

    // A tap on the dark area around the photo closes it; a tap on the photo
    // itself does not, so panning on a phone cannot dismiss it by accident.
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay || event.target === stage) close();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !overlay.hidden) {
        event.preventDefault();
        close();
      }
    });
  }

  function initReviewGuard() {
    var form = document.querySelector("[data-review-form]");
    if (!form) return;

    var reason = form.querySelector('[name="reason"]');

    if (reason) {
      reason.addEventListener("input", function () {
        reason.setCustomValidity("");
      });
    }

    form.addEventListener("submit", function (event) {
      var action = event.submitter ? event.submitter.value : "";
      var needsReason = action === "correction" || action === "flag";

      if (!reason || !needsReason) return;

      if (reason.value.trim().length < MIN_REASON) {
        event.preventDefault();
        reason.setCustomValidity(
          "Give a reason of at least " + MIN_REASON + " characters for a correction or a flag."
        );
        reason.reportValidity();
        reason.focus();
      }
    });
  }

  function start() {
    initZoom();
    initReviewGuard();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
