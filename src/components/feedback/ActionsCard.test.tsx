// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { summarizeActions } from "@/lib/owner-feedback-actions";
import { ActionsCard } from "./ActionsCard";

afterEach(cleanup);
it("7 aprovada: abre sem escrita; só o Plano de Marketing menciona o PDF", () => {
  const props = {
    title: "Checklist do corretor",
    list: "checklist" as const,
    summary: summarizeActions(
      [
        {
          id: "a",
          list: "checklist",
          label: "Visitei o imóvel",
          category: "Visita",
          sort: 1,
          weight: null,
        },
      ],
      {},
      "checklist",
    ),
    saving: null,
    onToggle: vi.fn(),
  };
  const { rerender } = render(<ActionsCard {...props} readOnly />);
  fireEvent.click(screen.getByRole("button", { name: /Checklist do corretor/ }));
  const box = screen.getByRole("checkbox");
  expect(box.getAttribute("aria-disabled")).toBe("true");
  expect(box.hasAttribute("disabled")).toBe(true);
  fireEvent.click(box);
  fireEvent.click(screen.getByText("Visitei o imóvel"));
  expect(props.onToggle).not.toHaveBeenCalled();
  expect(screen.queryByText(/PDF do proprietário/)).toBeNull();
  rerender(<ActionsCard {...props} />);
  expect(screen.queryByText(/PDF do proprietário/)).toBeNull();
  const marketing = summarizeActions(
    [{ id: "m", list: "marketing", label: "Fotos", category: "Divulgação", sort: 1, weight: null }],
    {},
    "marketing",
  );
  rerender(
    <ActionsCard {...props} title="Plano de Marketing" list="marketing" summary={marketing} />,
  );
  expect(screen.getByText(/PDF do proprietário/)).toBeTruthy();
  expect(screen.getByText(/0 de 1 feitas/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(props.onToggle).toHaveBeenCalledExactlyOnceWith("m", true);
});
