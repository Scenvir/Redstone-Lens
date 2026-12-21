import java.io.*;
import java.nio.file.*;
import java.util.*;
import com.google.gson.Gson;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.*;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.piston.PistonMovingBlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import static net.minecraft.world.level.block.state.properties.BlockStateProperties.POWERED;

class Experiment implements AutoCloseable {
  record Cell(int[] pos, String spec) {}
  record Plan(Cell[] cells, int lines, int pitch, int last) {}
  final Plan plan;
  final ServerLevel w;
  final PrintWriter trace, cost;
  final List<ChunkPos> chunks = new ArrayList<>();
  final List<BlockPos> switches = new ArrayList<>();
  final Map<BlockPos, String> previous = new HashMap<>();
  final Map<String, BlockState> parsed = new HashMap<>();
  int warm, round, age = -1;
  long start;

  Experiment(ServerLevel world, String[] args) throws IOException {
    w = world;
    plan = new Gson().fromJson(Files.readString(Path.of("plan.json")), Plan.class);
    trace = new PrintWriter("trace.tsv");
    cost = new PrintWriter("timing.tsv");
    for(int x = 0; x < 2; x++) for(int z = 0; z * 16 < plan.lines * plan.pitch; z++){
      var c = new ChunkPos(x,z);
      chunks.add(c);
      w.setChunkForced(c.x(),c.z(),true);
      w.getChunk(c.x(),c.z());
    }
  }
  BlockPos p(int x, int y, int z) { return new BlockPos(x,128 + y,z); }
  void install() throws Exception {
    var registry = w.registryAccess().lookupOrThrow(Registries.BLOCK);
    switches.clear();
    for (var cell : plan.cells) {
      var v = cell.pos;
      var at = p(v[0],v[1],v[2]);
      var st = parsed.get(cell.spec);
      if (st == null) {
        st = BlockStateParser.parseForBlock(registry,cell.spec,false).blockState();
        parsed.put(cell.spec,st);
      }
      w.setBlock(at,st,Block.UPDATE_KNOWN_SHAPE);
      if(st.is(Blocks.LEVER)) switches.add(at);
    }
    if(switches.size()!=plan.lines) throw new IllegalStateException("switch count");
  }
  void flip() {
    for(var at : switches) w.setBlockAndUpdate(at,w.getBlockState(at).cycle(POWERED));
  }
  void beforeTick() {
    if(age < 0) {
      if (++warm > 20000) throw new IllegalStateException("chunks");
      if (warm < 40 || chunks.stream().anyMatch(c->!w.areEntitiesActuallyLoadedAndTicking(c))) return;
      try {install();} catch (Exception e) {throw new RuntimeException(e);}
      age = 0;
      start = System.nanoTime();
      flip();
    } else if(age == 4) flip();
  }
  String describe(BlockState st) {
    var id = BuiltInRegistries.BLOCK.getKey(st.getBlock()).getPath();
    var props = new ArrayList<String>();
    for (var prop : st.getProperties())
      props.add(prop.getName()+"="+st.getValue(prop));
    Collections.sort(props);
    return id + (props.size()==0 ? "" : "["+String.join(",",props)+"]");
  }
  BlockState payload(BlockPos at) {
    var entity = w.getBlockEntity(at);
    if (!(entity instanceof PistonMovingBlockEntity e)) throw new IllegalStateException("missing movement at "+at);
    return e.getMovedState();
  }
  void sample() {
    for(int x=0; x<=18; x++) for(int y=0; y<=2; y++) for(int z=0; z<plan.pitch; z++) {
      var q=p(x,y,z);
      var st=w.getBlockState(q);
      var moving=st.is(Blocks.MOVING_PISTON);
      var data=moving?payload(q):st;
      for(int k=1; k<plan.lines; k++){
        var at=p(x,y,z+k*plan.pitch);
        if (w.getBlockState(at)!=st || (moving && payload(at)!=data))
          throw new IllegalStateException("lane "+k+" diverged at "+at+" gt "+age);
      }
      var value=(moving?"moving:":"")+describe(data);
      var prev=previous.put(q,value);
      if(!value.equals(prev) && !(prev==null && st.isAir()))
        trace.println(age+" "+x+" "+y+" "+z+" "+value);
    }
  }
  boolean step(){
    if(age<0) return false;
    ++age;
    if(round==0) sample();
    if(age<plan.last) return false;
    long elapsed = System.nanoTime()-start;
    if(!w.getEntities((Entity)null,new AABB(-1,120,-1,21,145,plan.lines*plan.pitch+1)).isEmpty())
      throw new IllegalStateException("unexpected entities");
    int count=0;
    for(int x=6; x<=18; x++) for(int k=0; k<plan.lines; k++)
      if(w.getBlockState(p(x,1,1+k*plan.pitch)).is(Blocks.STONE)) count++;
    cost.println(round+" "+elapsed+" "+count);
    cost.flush();
    if(round==16) return true;
    // Remove the wiring before its supports to avoid spawning items.
    // Drain old scheduled block and fluid ticks before reusing coordinates.
    for(int y=2; y>=0; y--) for(int x=0; x<=18; x++) for(int z=0; z<plan.lines*plan.pitch; z++)
      w.setBlock(p(x,y,z), Blocks.AIR.defaultBlockState(), Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
    age=-1;
    warm=0;
    round++;
    return false;
  }
  boolean clockDuringTrial() {return false;}
  public void close(){trace.close(); cost.close();}
}
