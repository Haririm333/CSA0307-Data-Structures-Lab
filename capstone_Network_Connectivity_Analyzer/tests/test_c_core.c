#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <assert.h>
#include "../src/graph.h"
#include "../src/hashtable.h"
#include "../src/maxheap.h"
#include "../src/bfs.h"
#include "../src/dfs.h"
#include "../src/unionfind.h"
#include "../src/dijkstra.h"
#include "../src/faults.h"

static int tests_run = 0;
static int tests_passed = 0;

#define TEST_ASSERT(cond, msg) do { \
    tests_run++; \
    if (cond) { \
        tests_passed++; \
    } else { \
        printf("FAILED [line %d]: %s\n", __LINE__, msg); \
    } \
} while (0)

void test_graph_basic(void) {
    Graph* g = graph_create(4);
    TEST_ASSERT(g != NULL, "Graph created");

    int id_a = graph_add_vertex(g, "A");
    int id_b = graph_add_vertex(g, "B");
    TEST_ASSERT(id_a == 0 && id_b == 1, "Vertices added with correct IDs");
    TEST_ASSERT(graph_find_vertex(g, "A") == 0, "Find vertex A");
    TEST_ASSERT(graph_find_vertex(g, "Unknown") == -1, "Find unknown vertex returns -1");

    bool added = graph_add_edge(g, "A", "B", 10);
    TEST_ASSERT(added, "Edge A-B added");
    TEST_ASSERT(graph_has_edge(g, id_a, id_b), "Graph has edge A-B");
    TEST_ASSERT(graph_has_edge(g, id_b, id_a), "Graph has edge B-A (undirected)");
    TEST_ASSERT(g->vertices[id_a].degree == 1, "Vertex A degree is 1");
    TEST_ASSERT(g->vertices[id_b].degree == 1, "Vertex B degree is 1");

    // Self loop rejected
    TEST_ASSERT(!graph_add_edge(g, "A", "A", 5), "Self-loop rejected");

    graph_free(g);
}

void test_sample_small_bridges(void) {
    Graph* g = graph_load_from_file("data/sample_small.txt");
    TEST_ASSERT(g != NULL, "Loaded sample_small.txt");
    if (!g) return;

    TEST_ASSERT(g->num_vertices == 4, "sample_small has 4 vertices");

    FaultResult* fres = faults_detect(g);
    TEST_ASSERT(fres != NULL, "faults_detect executed");
    if (fres) {
        TEST_ASSERT(fres->bridge_count == 3, "sample_small has exactly 3 bridges");
        TEST_ASSERT(fres->articulation_count == 2, "sample_small has 2 articulation points");
        fault_result_free(fres);
    }
    graph_free(g);
}

void test_sample_dijkstra(void) {
    Graph* g = graph_load_from_file("data/sample_dijkstra.txt");
    TEST_ASSERT(g != NULL, "Loaded sample_dijkstra.txt");
    if (!g) return;

    int src = graph_find_vertex(g, "A");
    int dst = graph_find_vertex(g, "D");
    TEST_ASSERT(src >= 0 && dst >= 0, "A and D found in sample_dijkstra");

    DijkstraResult* dres = dijkstra_shortest_path(g, src, dst);
    TEST_ASSERT(dres != NULL, "Dijkstra ran successfully");
    if (dres) {
        TEST_ASSERT(dres->reachable == true, "A to D is reachable");
        TEST_ASSERT(dres->total_cost == 5, "Shortest path cost is 5");
        TEST_ASSERT(dres->path_len == 3, "Path length is 3 nodes (A, B, D)");
        if (dres->path_len == 3) {
            TEST_ASSERT(strcmp(g->vertices[dres->path[0]].name, "A") == 0, "Path[0] is A");
            TEST_ASSERT(strcmp(g->vertices[dres->path[1]].name, "B") == 0, "Path[1] is B");
            TEST_ASSERT(strcmp(g->vertices[dres->path[2]].name, "D") == 0, "Path[2] is D");
        }
        dijkstra_result_free(dres);
    }
    graph_free(g);
}

void test_sample_disconnected(void) {
    Graph* g = graph_load_from_file("data/sample_disconnected.txt");
    TEST_ASSERT(g != NULL, "Loaded sample_disconnected.txt");
    if (!g) return;

    ComponentList* comps = uf_get_components(g);
    TEST_ASSERT(comps != NULL, "uf_get_components succeeded");
    if (comps) {
        TEST_ASSERT(comps->count >= 2, "sample_disconnected has 2 or more components");
        component_list_free(comps);
    }

    int u = graph_find_vertex(g, "A");
    int v = graph_find_vertex(g, "D");
    int iso = graph_find_vertex(g, "F");

    TEST_ASSERT(bfs_connected(g, u, v) == false, "A and D not connected in disconnected sample");
    TEST_ASSERT(dfs_connected(g, u, v) == false, "DFS agrees A and D not connected");
    TEST_ASSERT(g->vertices[iso].degree == 0, "Device F is isolated (degree 0)");

    graph_free(g);
}

void test_simulation(void) {
    Graph* g = graph_load_from_file("data/sample_small.txt");
    TEST_ASSERT(g != NULL, "Loaded sample_small for simulation test");
    if (!g) return;

    SimResult* sres = faults_simulate_link(g, "A", "B");
    TEST_ASSERT(sres != NULL, "Simulate link A-B ran");
    if (sres) {
        TEST_ASSERT(sres->components_before == 1, "Components before was 1");
        TEST_ASSERT(sres->components_after == 2, "Components after is 2");
        sim_result_free(sres);
    }

    SimResult* dres = faults_simulate_device(g, "B");
    TEST_ASSERT(dres != NULL, "Simulate device B ran");
    if (dres) {
        TEST_ASSERT(dres->components_before == 1, "Components before was 1");
        TEST_ASSERT(dres->components_after == 2, "Components after is 2");
        sim_result_free(dres);
    }
    graph_free(g);
}

void test_hashtable_collisions_and_edge_cases(void) {
    /* Force collisions using a small 2-bucket table */
    HashTable* ht = ht_create(2);
    TEST_ASSERT(ht != NULL, "HashTable created with 2 buckets");
    TEST_ASSERT(ht_lookup(ht, "Missing", NULL, NULL) == -1, "Lookup in empty table returns -1");
    TEST_ASSERT(ht_remove(ht, "Missing") == false, "Remove in empty table returns false");

    const char* names[6] = { "Core_R1", "Core_R2", "Eng_SW", "Dorm_SW", "App_Server", "Monitor_NOC" };
    for (int i = 0; i < 6; i++) {
        TEST_ASSERT(ht_insert(ht, names[i], i), "HashTable insert succeeded");
    }
    TEST_ASSERT(ht->size == 6, "HashTable size is 6");
    TEST_ASSERT(ht->collisions >= 4, "Forced 2-bucket HashTable recorded >= 4 collisions");
    TEST_ASSERT(ht_max_chain_len(ht) >= 2, "Chain length >= 2 under collision");

    /* Verify every collided key retrieves the exact value */
    for (int i = 0; i < 6; i++) {
        int b = -1, steps = 0;
        int val = ht_lookup(ht, names[i], &b, &steps);
        TEST_ASSERT(val == i, "Collided key lookup returned exact vertex ID");
        TEST_ASSERT(b >= 0 && b < 2 && steps >= 1, "Lookup reported valid bucket and probe steps");
    }

    /* Update existing key */
    TEST_ASSERT(ht_insert(ht, "Eng_SW", 99), "HashTable overwrite existing key succeeded");
    TEST_ASSERT(ht_lookup(ht, "Eng_SW", NULL, NULL) == 99, "Overwritten value retrieved");
    TEST_ASSERT(ht->size == 6, "Size stayed 6 after update");

    /* Remove middle/head key inside chain */
    TEST_ASSERT(ht_remove(ht, "Core_R2"), "HashTable remove existing key succeeded");
    TEST_ASSERT(ht_lookup(ht, "Core_R2", NULL, NULL) == -1, "Removed key returns -1");
    TEST_ASSERT(ht->size == 5, "Size decremented to 5 after remove");

    ht_free(ht);
}

void test_maxheap_ordering_and_ties(void) {
    AlertMaxHeap* h = maxheap_create(4);
    TEST_ASSERT(h != NULL, "AlertMaxHeap created");
    AlertItem out;
    TEST_ASSERT(maxheap_pop(h, &out) == false, "Pop on empty max-heap returns false");
    TEST_ASSERT(maxheap_peek(h, &out) == false, "Peek on empty max-heap returns false");

    AlertItem items[5] = {
        { "a1", 2, 3, 10, 1, "Link A-B", "Medium sev" },
        { "a2", 4, 2, 12, 2, "Link B-C", "Crit sev fewer affected" },
        { "a3", 4, 5, 15, 3, "Device Core", "Crit sev more affected newer" },
        { "a4", 4, 5,  8, 4, "Link Core-Eng", "Crit sev same affected OLDER" },
        { "a5", 4, 5,  8, 5, "Link X-Y", "Crit sev same affected same tick higher seq" }
    };

    for (int i = 0; i < 5; i++) {
        TEST_ASSERT(maxheap_push(h, &items[i]), "MaxHeap push succeeded (tests resize from cap 4)");
    }
    TEST_ASSERT(h->size == 5, "MaxHeap size is 5 after resize");

    /* Expected pop order: a4 -> a5 -> a3 -> a2 -> a1 */
    const char* expected[5] = { "a4", "a5", "a3", "a2", "a1" };
    for (int i = 0; i < 5; i++) {
        TEST_ASSERT(maxheap_pop(h, &out), "MaxHeap pop succeeded");
        TEST_ASSERT(strcmp(out.id, expected[i]) == 0, "MaxHeap tie-breaking matches severity -> affected -> oldest");
    }
    TEST_ASSERT(h->size == 0, "MaxHeap empty after popping all items");

    maxheap_free(h);
}

void test_graph_metadata_and_empty_cases(void) {
    Graph* empty = graph_create(4);
    TEST_ASSERT(empty != NULL, "Empty graph created");
    TEST_ASSERT(graph_find_vertex(empty, "A") == -1, "Empty graph lookup returns -1");
    FaultResult* ef = faults_detect(empty);
    TEST_ASSERT(ef != NULL && ef->bridge_count == 0 && ef->articulation_count == 0, "Fault detection on empty graph safe");
    if (ef) fault_result_free(ef);
    ComponentList* ec = uf_get_components(empty);
    TEST_ASSERT(ec != NULL && ec->count == 0, "Components on empty graph is 0");
    if (ec) component_list_free(ec);
    graph_free(empty);

    Graph* g = graph_create(4);
    graph_add_vertex(g, "NOC");
    graph_set_vertex_meta(g, "NOC", "monitor", true);
    graph_add_vertex(g, "R1");
    graph_set_vertex_meta(g, "R1", "router", false);
    graph_add_edge_full(g, "NOC", "R1", 15, 5, 2, 100);
    int nid = graph_find_vertex(g, "NOC");
    TEST_ASSERT(nid == 0 && g->vertices[nid].is_monitor == true, "Monitor metadata preserved");
    TEST_ASSERT(strcmp(g->vertices[nid].type, "monitor") == 0, "Device type preserved");
    TEST_ASSERT(g->vertices[nid].head != NULL && g->vertices[nid].head->base_latency == 5 && g->vertices[nid].head->cost == 15, "Link attributes preserved");
    graph_free(g);
}

int main(void) {
    printf("=========================================\n");
    printf("  RUNNING C CORE UNIT TESTS             \n");
    printf("=========================================\n");

    test_graph_basic();
    test_sample_small_bridges();
    test_sample_dijkstra();
    test_sample_disconnected();
    test_simulation();
    test_hashtable_collisions_and_edge_cases();
    test_maxheap_ordering_and_ties();
    test_graph_metadata_and_empty_cases();

    printf("\nC Unit Tests: %d passed / %d run\n", tests_passed, tests_run);
    if (tests_passed == tests_run) {
        printf("ALL C UNIT TESTS PASSED SUCCESSFULLY!\n");
        return 0;
    } else {
        printf("SOME C TESTS FAILED!\n");
        return 1;
    }
}
