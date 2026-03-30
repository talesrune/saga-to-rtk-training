import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
  
  const pokemonApi = createApi({
    baseQuery: fetchBaseQuery({ baseUrl: 'https://example.com/pokemon' }),
    endpoints: (build) => ({
      getPokemon: build.infiniteQuery({
        infiniteQueryOptions: {
          initialPageParam: 1,
          getNextPageParam: (lastPage, allPages, lastPageParam, allPageParams) =>
            lastPageParam + 1,
        },
        query({ queryArg, pageParam }) {
          return `/type/${queryArg}?page=${pageParam}`
        },
      }),
    }),
  })
  
  function PokemonList({ pokemonType }: { pokemonType: string }) {
    const { data, isFetching, fetchNextPage, fetchPreviousPage, refetch } =
      pokemonApi.useGetPokemonInfiniteQuery(pokemonType)
  
    const handleNextPage = async () => {
      await fetchNextPage()
    }
  
    const handleRefetch = async () => {
      await refetch()
    }
  
    const allResults = data?.pages.flat() ?? []
  
    return (
      <div>
        <div>Type: {pokemonType}</div>
        <div>
          {allResults.map((pokemon, i: number | null | undefined) => (
            <div key={i}>{pokemon.name}</div>
          ))}
        </div>
        <button onClick={() => handleNextPage()}>Fetch More</button>
        <button onClick={() => handleRefetch()}>Refetch</button>
      </div>
    )
  }