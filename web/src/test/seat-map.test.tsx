import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SeatMap } from "@shared/components/SeatMap";
import { formatSeatCode, seatTierForSeatNo, type SeatMapConfig } from "@shared/lib/bus";

describe("dynamic seat map configuration & rendering", () => {
  const config: SeatMapConfig = {
    leftCols: 2,
    rightCols: 1,
    tiers: [
      { id: "luxury", name: "Luxury", price: 500, rows: ["A"] },
      { id: "economy", name: "Economy", price: 320, rows: ["B"] },
    ],
  };

  it("formats row-letter + column-number codes accurately", () => {
    expect(formatSeatCode(1, config)).toBe("A1");
    expect(formatSeatCode(3, config)).toBe("A3");
    expect(formatSeatCode(4, config)).toBe("B1");
  });

  it("computes custom tier pricing per row", () => {
    expect(seatTierForSeatNo(2, 300, config)).toEqual({ name: "Luxury", price: 500 });
    expect(seatTierForSeatNo(5, 300, config)).toEqual({ name: "Economy", price: 320 });
  });

  it("renders legend, column numbers, row letters, and red/green seat states", () => {
    render(
      <SeatMap
        seatsTotal={6}
        basePrice={300}
        seatConfig={config}
        taken={[2]}
        selected={[4]}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(screen.getByText("Booked / Unavailable")).toBeInTheDocument();

    const booked = screen.getByRole("button", { name: /Seat A2/i });
    expect(booked).toBeDisabled();
    expect(booked.className).toContain("bg-red-100");

    const available = screen.getByRole("button", { name: /Seat A1/i });
    expect(available).toBeEnabled();
    expect(available.className).toContain("bg-emerald-50");
  });
});
