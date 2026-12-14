/** Room left for a list, in pixels, between its top and the lowest edge that hides it. */
export function roomBelow(top: number, edges: number[], margin = 8, minimum = 120): number {
	const finite = edges.filter((e) => Number.isFinite(e) && e > 0);
	if (finite.length === 0) return minimum;
	return Math.max(minimum, Math.round(Math.min(...finite) - top - margin));
}

/** Bottom edge, in viewport pixels, of an element that is showing; null if it isn't. */
function shownBottom(el: Element | null | undefined): number | null {
	if (!el) return null;
	const r = el.getBoundingClientRect();
	return r.height > 0 ? r.bottom : null;
}

/** Top edge, in viewport pixels, of an element that is showing; null if it isn't. */
function shownTop(el: Element | null | undefined): number | null {
	if (!el) return null;
	const r = el.getBoundingClientRect();
	return r.height > 0 ? r.top : null;
}

/**
 * On phones and tablets, keep a panel clear of what Obsidian draws over the note:
 * the status bar and floating note header above, and the on-screen keyboard,
 * mobile toolbar and navigation bar below. Sets --beacon-top (where the panel
 * starts) and --beacon-room (how tall its list may grow). Returns a function
 * that stops tracking.
 */
export function fitAboveKeyboard(root: HTMLElement, host: HTMLElement): () => void {
	const win = root.win;
	const doc = root.doc;
	const viewport = win.visualViewport;
	let frame = 0;

	const apply = (): void => {
		frame = 0;
		const hostRect = host.getBoundingClientRect();

		// Start below the status bar and any note header floating over the host.
		const inset = parseFloat(win.getComputedStyle(doc.body).getPropertyValue("--safe-area-inset-top")) || 0;
		const header = host.closest(".workspace-leaf-content")?.querySelector(":scope > .view-header");
		const cover = Math.max(inset, shownBottom(header) ?? 0);
		if (cover > hostRect.top) root.style.setProperty("--beacon-top", `${Math.round(cover - hostRect.top + 8)}px`);
		else root.style.removeProperty("--beacon-top");

		// The list starts just under the bar, which stays put while results change.
		const lead = root.firstElementChild;
		if (!lead) return;
		const top = lead.getBoundingClientRect().bottom + 6;
		const edges = [hostRect.bottom, win.innerHeight];
		if (viewport) edges.push(viewport.offsetTop + viewport.height);
		for (const sel of [".mobile-toolbar", ".mobile-navbar"]) {
			const edge = shownTop(doc.querySelector(sel));
			if (edge !== null && edge > top) edges.push(edge);
		}
		root.style.setProperty("--beacon-room", `${roomBelow(top, edges)}px`);
	};
	const schedule = (): void => {
		if (frame === 0) frame = win.requestAnimationFrame(apply);
	};

	apply();
	viewport?.addEventListener("resize", schedule);
	viewport?.addEventListener("scroll", schedule);
	win.addEventListener("resize", schedule);

	return () => {
		if (frame !== 0) win.cancelAnimationFrame(frame);
		viewport?.removeEventListener("resize", schedule);
		viewport?.removeEventListener("scroll", schedule);
		win.removeEventListener("resize", schedule);
	};
}
