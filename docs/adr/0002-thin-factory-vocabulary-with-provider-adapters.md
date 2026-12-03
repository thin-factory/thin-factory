# Thin Factory vocabulary is canonical; providers sit behind adapters

The Thin Factory speaks only its own terms (Issue, Idea, Ready, Build, Owner Decision…) and reaches Linear, GitHub and any future tool through a translation layer per provider. Install likewise picks provider-specific setup instructions after asking the Owner which tools the Project uses. We start with Linear only, but pay the adapter cost now so adding GitHub Issues or another tracker means writing one adapter, not touching the loops.
