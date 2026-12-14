/** Room left for a list, in pixels, between its top and the lowest edge that hides it. */
export function roomBelow(top: number, edges: number[], margin = 8, minimum = 120): number {
	const finite = edges.filter((e) => Number.isFinite(e) && e > 0);
	if (finite.length === 0) return minimum;
	return Math.max(minimum, Math.round(Math.min(...finite) - top - margin));
}

/**
 * On phones and tablets, keep a panel's list above the on-screen keyboard and the
 * mobile toolbar. Sets --beacon-room on the panel; the stylesheet caps the list's
 * height with it. Returns a function that stops tracking.
 */
export function fitAboveKeyboard(root: HTMLElement, host: HTMLElement): () => void {
	const win = root.win;
	const doc = root.doc;
	const viewport = win.visualViewport;
	let frame = 0;

	const apply = (): void => {
		frame = 0;
		// The list starts just under the bar, which stays put while results change.
		const lead = root.firstElementChild;
		if (!lead) return;
		const top = lead.getBoundingClientRect().bottom + 6;
		const edges = [host.getBoundingClientRect().bottom, win.innerHeight];
		if (viewport) edges.push(viewport.offsetTop + viewport.height);
		const toolbar = doc.querySelector<HTMLElement>(".mobile-toolbar");
		if (toolbar) {
			const r = toolbar.getBoundingClientRect();
			if (r.height > 0) edges.push(r.top);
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
