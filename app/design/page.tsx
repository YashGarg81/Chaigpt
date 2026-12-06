import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="min-h-screen bg-background px-6 py-12 text-foreground md:px-12">
      <div className="mx-auto max-w-6xl space-y-10">
        <header className="space-y-3">
          <Badge variant="outline" className="border-primary/40 text-primary">Citrus Ledger / Foundation</Badge>
          <h1 className="text-4xl font-semibold tracking-tight md:text-6xl">A bright ledger for better thinking.</h1>
          <p className="max-w-2xl text-lg text-muted-foreground">The Milestone 1 token and primitive reference for ChaiGPT. This route is development-only.</p>
        </header>

        <section className="grid gap-4 md:grid-cols-3">
          {[
            ["Canvas", "bg-background", "Reading surface"],
            ["Turmeric", "bg-primary", "Actions and focus"],
            ["Tea leaf", "bg-accent", "Context and healthy state"],
          ].map(([name, color, description]) => (
            <Card key={name}>
              <CardContent className="space-y-4 pt-6">
                <div className={`h-20 rounded-xl ${color}`} aria-hidden="true" />
                <div><p className="font-medium">{name}</p><p className="text-sm text-muted-foreground">{description}</p></div>
              </CardContent>
            </Card>
          ))}
        </section>

        <Card>
          <CardHeader><CardTitle>Primitive states</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3">
            <Button>Primary action</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Quiet action</Button>
            <Button variant="destructive">Destructive</Button>
            <Button disabled>Disabled</Button>
          </CardContent>
        </Card>

        <section className="grid gap-4 md:grid-cols-2">
          <Card><CardHeader><CardTitle>Reading rhythm</CardTitle></CardHeader><CardContent className="space-y-3 text-muted-foreground"><p>Long answers should feel calm, structured, and easy to scan.</p><p>Use semantic tokens for contrast and keep supporting metadata visibly secondary.</p></CardContent></Card>
          <Card><CardHeader><CardTitle>Implementation rule</CardTitle></CardHeader><CardContent className="text-muted-foreground">Migrate existing surfaces incrementally. Preserve behavior, DOM hooks, and API contracts.</CardContent></Card>
        </section>
      </div>
    </main>
  );
}
